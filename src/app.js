import "dotenv/config";
import cors from "cors";
import express from "express";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { clerkAuthMiddleware } from "./middleware/clerk-auth.middleware.js";
import { createConversationRouter } from "./routes/conversation.routes.js";
import prisma from "./services/prisma.service.js";
import { getRedisClient } from "./services/cache.service.js";
import pdfRoutes from "./routes/pdf.routes.js";

const app = express();

// Middleware
const allowedOrigins = [
    process.env.FRONTEND_ORIGIN,
    "https://ai-studyos.vercel.app",
    "http://localhost:5173",
    "http://localhost:8080",
].filter(Boolean);

app.use(
    cors({
        credentials: true,
        origin: (origin, callback) => {
            if (!origin || allowedOrigins.includes(origin)) {
                return callback(null, true);
            }

            return callback(new Error(`CORS blocked origin: ${origin}`));
        },
    }),
);
app.use(clerkAuthMiddleware());
app.use(express.json({ limit: "256kb" }));

// Lightweight request correlation makes distributed logs easier to trace.
app.use((req, res, next) => {
    req.requestId = req.get("x-request-id") || crypto.randomUUID();
    res.setHeader("x-request-id", req.requestId);
    next();
});

// PDF routes
app.use("/api/pdf", pdfRoutes);
app.use("/api/conversations", createConversationRouter());

// Homepage endpoint
app.get("/", (req, res) => {
    res.status(200).json({
        success: true,
        message: "AI StudyOS backend is running!"
    });
});

// Health check endpoint
// Liveness only answers whether this process is running.
app.get("/api/health/live", (req, res) => {
    res.status(200).json({ success: true, status: "alive" });
});

// Readiness checks dependencies so a load balancer can stop routing traffic
// to an instance that cannot serve requests. Redis is optional (cache fallback).
app.get("/api/health/ready", async (req, res) => {
    const checks = { database: false, redis: !process.env.REDIS_URL };
    try {
        await prisma.$queryRaw`SELECT 1`;
        checks.database = true;
    } catch (error) {
        console.error("Readiness database check failed:", error.message);
    }
    if (process.env.REDIS_URL) {
        try {
            const redis = await getRedisClient();
            checks.redis = Boolean(redis && (await redis.ping()) === "PONG");
        } catch (error) {
            console.error("Readiness Redis check failed:", error.message);
        }
    }
    const ready = checks.database && checks.redis;
    res.status(ready ? 200 : 503).json({ success: ready, status: ready ? "ready" : "not-ready", checks });
});

// Backwards-compatible health endpoint.
app.get("/api/health", (req, res) => {
    res.status(200).json({ success: true, status: "healthy" });
});

const PORT = process.env.PORT || 5000;
const isMainModule = process.argv[1] === fileURLToPath(import.meta.url);

if (isMainModule) {
    const server = app.listen(PORT, () => {
        console.log(`Server running at http://localhost:${PORT}`);
    });

    // Graceful shutdown: stop accepting new work, then close shared resources.
    let shuttingDown = false;
    const shutdown = (signal) => {
        if (shuttingDown) return;
        shuttingDown = true;
        console.info(`${signal} received; draining HTTP server`);
        server.close(async (error) => {
            if (error) console.error("HTTP shutdown error:", error);
            try {
                await prisma.$disconnect();
                const redis = await getRedisClient();
                if (redis?.isOpen) await redis.quit();
            } catch (closeError) {
                console.error("Dependency shutdown error:", closeError);
            } finally {
                process.exit(error ? 1 : 0);
            }
        });
        setTimeout(() => process.exit(1), 15000).unref();
    };
    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));
}

export default app;
