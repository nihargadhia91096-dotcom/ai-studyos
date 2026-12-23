import { Queue } from "bullmq";
import { logger } from "./logging.service.js";

const PDF_QUEUE_NAME = "pdf-processing";
const PDF_DEAD_LETTER_QUEUE_NAME = "pdf-processing-dead-letter";
let queue;
let deadLetterQueue;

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

function getPdfDeadLetterQueue() {
    if (!deadLetterQueue) {
        deadLetterQueue = new Queue(PDF_DEAD_LETTER_QUEUE_NAME, {
            connection: getQueueConnectionOptions(),
            defaultJobOptions: {
                attempts: 1,
                removeOnComplete: false,
                removeOnFail: false,
            },
        });
        deadLetterQueue.on("error", (error) => {
            console.error("PDF dead-letter queue error:", error.message);
        });
    }

    return deadLetterQueue;
}

function isFinalPdfJobFailure(job, error) {
    if (error?.name === "UnrecoverableError") {
        return true;
    }

    const attempts = Number(job?.opts?.attempts) || 1;
    const attemptsMade = Number(job?.attemptsMade) || 0;
    return attemptsMade >= attempts;
}

async function enqueuePdfDeadLetter(
    job,
    error,
    deadLetterQueueInstance = getPdfDeadLetterQueue(),
) {
    if (!isFinalPdfJobFailure(job, error)) {
        return null;
    }

    const originalJobId = String(job?.id ?? "unknown");
    const failedAt = new Date().toISOString();
    return deadLetterQueueInstance.add(
        "failed-pdf",
        {
            documentId: job?.data?.documentId,
            ownerClerkId: job?.data?.ownerClerkId,
            requestId: job?.data?.requestId,
            originalJobId,
            failedReason: error?.message || "Unknown PDF processing failure",
            attemptsMade: Number(job?.attemptsMade) || 0,
            failedAt,
        },
        {
            jobId: `dead-letter-${originalJobId}-${failedAt}`,
        },
    );
}

async function enqueuePdfProcessing(data) {
    const job = await getPdfQueue().add("process-pdf", data, {
        jobId: data.documentId,
    });
    return job.id;
}

async function checkPdfQueueAvailability(queueInstance = getPdfQueue()) {
    await queueInstance.getJobCounts("waiting");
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

async function getPdfDeadLetterQueueMetrics(
    deadLetterQueueInstance = getPdfDeadLetterQueue(),
) {
    const counts = await deadLetterQueueInstance.getJobCounts(
        "waiting",
        "active",
        "completed",
        "failed",
        "delayed",
    );
    logger.info("pdf.dead_letter_queue.metrics", counts);
    return counts;
}

async function closePdfQueue() {
    if (queue) {
        await queue.close();
        queue = undefined;
    }
    if (deadLetterQueue) {
        await deadLetterQueue.close();
        deadLetterQueue = undefined;
    }
}

export {
    checkPdfQueueAvailability,
    closePdfQueue,
    enqueuePdfDeadLetter,
    enqueuePdfProcessing,
    getPdfDeadLetterQueue,
    getPdfDeadLetterQueueMetrics,
    getPdfQueue,
    getQueueConnectionOptions,
    getPdfQueueMetrics,
    isFinalPdfJobFailure,
    PDF_DEAD_LETTER_QUEUE_NAME,
    PDF_QUEUE_NAME,
};
