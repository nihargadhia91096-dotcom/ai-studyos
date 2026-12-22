import { Queue } from "bullmq";
import { logger } from "./logging.service.js";

const PDF_QUEUE_NAME = "pdf-processing";
let queue;

function getQueueConnectionOptions(redisUrl = process.env.QUEUE_REDIS_URL) {
    if (!redisUrl) {
        throw new Error("QUEUE_REDIS_URL must be configured.");
    }

    const parsedUrl = new URL(redisUrl);
    if (parsedUrl.protocol !== "redis:" && parsedUrl.protocol !== "rediss:") {
        throw new Error("QUEUE_REDIS_URL must use redis:// or rediss://.");
    }

    if (!parsedUrl.hostname) {
        throw new Error("QUEUE_REDIS_URL must include a host.");
    }

    const databasePath = parsedUrl.pathname.slice(1);
    const database = databasePath ? Number(databasePath) : 0;
    const port = parsedUrl.port ? Number(parsedUrl.port) : 6379;
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("QUEUE_REDIS_URL must include a valid port.");
    }
    if (!Number.isInteger(database) || database < 0) {
        throw new Error("QUEUE_REDIS_URL must include a valid database number.");
    }

    return {
        host: parsedUrl.hostname,
        port,
        db: database,
        ...(parsedUrl.username
            ? { username: decodeURIComponent(parsedUrl.username) }
            : {}),
        ...(parsedUrl.password
            ? { password: decodeURIComponent(parsedUrl.password) }
            : {}),
        ...(parsedUrl.protocol === "rediss:" ? { tls: {} } : {}),
        maxRetriesPerRequest: null,
    };
}

function getPdfQueue() {
    if (!queue) {
        queue = new Queue(PDF_QUEUE_NAME, {
            connection: getQueueConnectionOptions(),
            defaultJobOptions: {
                attempts: 3,
                backoff: { type: "exponential", delay: 2_000 },
                removeOnComplete: { count: 1_000 },
                removeOnFail: { count: 1_000 },
            },
        });
        queue.on("error", (error) => {
            console.error("PDF queue error:", error.message);
        });
    }

    return queue;
}

async function enqueuePdfProcessing(data) {
    const job = await getPdfQueue().add("process-pdf", data, {
        jobId: data.documentId,
    });
    return job.id;
}

async function checkPdfQueueAvailability() {
    const queueClient = await getPdfQueue().client;
    const result = await queueClient.ping();
    if (result !== "PONG") {
        throw new Error("PDF processing queue did not return PONG.");
    }
}

async function getPdfQueueMetrics(queueInstance = getPdfQueue()) {
    const counts = await queueInstance.getJobCounts(
        "waiting",
        "active",
        "completed",
        "failed",
        "delayed",
    );
    logger.info("pdf.queue.metrics", counts);
    return counts;
}

async function closePdfQueue() {
    if (queue) {
        await queue.close();
        queue = undefined;
    }
}

export {
    checkPdfQueueAvailability,
    closePdfQueue,
    enqueuePdfProcessing,
    getPdfQueue,
    getQueueConnectionOptions,
    getPdfQueueMetrics,
    PDF_QUEUE_NAME,
};
