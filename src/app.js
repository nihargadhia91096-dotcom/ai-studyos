import "dotenv/config";
import cors from "cors";
import express from "express";
import { fileURLToPath } from "node:url";
import { createRequestLoggingMiddleware } from "./services/logging.service.js";
import {
    createMetricsMiddleware,
    getMetrics,
    getMetricsContentType,
} from "./services/metrics.service.js";
import { clerkAuthMiddleware } from "./middleware/clerk-auth.middleware.js";
import { createConversationRouter } from "./routes/conversation.routes.js";
import prisma from "./services/prisma.service.js";
import { getRedisClient } from "./services/cache.service.js";
import { checkChromaAvailability } from "./services/chroma.service.js";
import {
    checkObjectStorageAvailability,
    closeObjectStorage,
} from "./services/object-storage.service.js";
import {
    checkPdfQueueAvailability,
    closePdfQueue,
} from "./services/pdf-queue.service.js";
import { createPdfQueueWorker } from "./services/pdf-queue-worker.service.js";
import { createPdfRouter } from "./routes/pdf.routes.js";
import {
    createCorsOriginValidator,
    getAllowedOrigins,
} from "./services/cors.service.js";

const app = express();

app.get("/api/metrics", async (req, res) => {
    try {
        res.setHeader("Content-Type", getMetricsContentType());
        res.status(200).send(await getMetrics());
    } catch (error) {
        res.status(500).json({
            success: false,
            message: "Metrics could not be collected.",
        });
    }
});
app.use(createMetricsMiddleware());

// Middleware
const allowedOrigins = getAllowedOrigins();

app.use(
    cors({
        credentials: true,
        origin: createCorsOriginValidator(allowedOrigins),
    }),
);
app.use(
    clerkAuthMiddleware({
        authorizedParties: allowedOrigins,
        clockSkewInMs: 30_000,
    }),
);
app.use(express.json({ limit: "256kb" }));

// Structured request logging and correlation for distributed tracing.
app.use(createRequestLoggingMiddleware());

// PDF routes
app.use("/api/pdf", createPdfRouter());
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
    const checks = {
        database: false,
        redis: !process.env.REDIS_URL,
        chroma: false,
        objectStorage: false,
        pdfQueue: false,
    };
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
    try {
        await checkChromaAvailability();
        checks.chroma = true;
    } catch (error) {
        console.error("Readiness Chroma check failed:", error.message);
    }
    try {
        await checkObjectStorageAvailability();
        checks.objectStorage = true;
    } catch (error) {
        console.error("Readiness object storage check failed:", error.message);
    }
    try {
        await checkPdfQueueAvailability();
        checks.pdfQueue = true;
    } catch (error) {
        console.error("Readiness PDF queue check failed:", error.message);
    }
    const ready =
        checks.database &&
        checks.redis &&
        checks.chroma &&
        checks.objectStorage &&
        checks.pdfQueue;
    res.status(ready ? 200 : 503).json({ success: ready, status: ready ? "ready" : "not-ready", checks });
});

// Backwards-compatible health endpoint.
app.get("/api/health", (req, res) => {
    res.status(200).json({ success: true, status: "healthy" });
});

const PORT = process.env.PORT || 5000;
const isMainModule = process.argv[1] === fileURLToPath(import.meta.url);

if (isMainModule) {
    const runPdfWorkerInProcess =
        process.env.PDF_WORKER_IN_PROCESS === "true";
    const inProcessWorker = runPdfWorkerInProcess
        ? createPdfQueueWorker({
              concurrency: Number(process.env.PDF_WORKER_CONCURRENCY ?? 1),
          })
        : null;
    const server = app.listen(PORT, () => {
        console.log(`Server running at http://localhost:${PORT}`);
        if (inProcessWorker) {
            console.log("PDF worker is running inside the API process.");
        }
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
                if (inProcessWorker) await inProcessWorker.close();
                await prisma.$disconnect();
                const redis = await getRedisClient();
                if (redis?.isOpen) await redis.quit();
                await closePdfQueue();
                await closeObjectStorage();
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
