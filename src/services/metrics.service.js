import client from "prom-client";

const register = new client.Registry();
client.collectDefaultMetrics({ register });

const httpRequestDuration = new client.Histogram({
    name: "studyos_http_request_duration_seconds",
    help: "HTTP request duration in seconds",
    labelNames: ["method", "route", "status_code"],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60],
    registers: [register],
});

const httpRequestTotal = new client.Counter({
    name: "studyos_http_requests_total",
    help: "Total HTTP requests",
    labelNames: ["method", "route", "status_code"],
    registers: [register],
});

const ragRequestsTotal = new client.Counter({
    name: "studyos_rag_requests_total",
    help: "Total RAG generation requests",
    labelNames: ["mode", "cached", "status"],
    registers: [register],
});

const pdfQueueJobsTotal = new client.Counter({
    name: "studyos_pdf_queue_jobs_total",
    help: "PDF queue job lifecycle events",
    labelNames: ["status"],
    registers: [register],
});

function normalizeRoute(req) {
    if (typeof req.route?.path === "string") {
        return req.route.path;
    }

    const path = req.originalUrl?.split("?")[0] || req.url || "unknown";
    return path
        .replace(/\/[0-9a-fA-F-]{8,}(?=\/|$)/g, "/:id")
        .replace(/\/[a-z][a-z0-9]{10,}(?=\/|$)/gi, "/:id")
        .slice(0, 200);
}

function createMetricsMiddleware() {
    return (req, res, next) => {
        if (req.path === "/api/metrics") {
            return next();
        }

        const startedAt = process.hrtime.bigint();
        res.on("finish", () => {
            const durationSeconds =
                Number(process.hrtime.bigint() - startedAt) / 1_000_000_000;
            const labels = {
                method: req.method,
                route: normalizeRoute(req),
                status_code: String(res.statusCode),
            };
            httpRequestDuration.observe(labels, durationSeconds);
            httpRequestTotal.inc(labels);
        });

        next();
    };
}

async function getMetrics() {
    return register.metrics();
}

function getMetricsContentType() {
    return register.contentType;
}

export {
    createMetricsMiddleware,
    getMetrics,
    getMetricsContentType,
    pdfQueueJobsTotal,
    ragRequestsTotal,
    register,
};
