import "dotenv/config";
import prisma from "./services/prisma.service.js";
import { getPdfDeadLetterQueueMetrics, getPdfQueueMetrics } from "./services/pdf-queue.service.js";
import {
    closeObjectStorage,
} from "./services/object-storage.service.js";
import { logger } from "./services/logging.service.js";
import { createPdfQueueWorker } from "./services/pdf-queue-worker.service.js";

const concurrency = Number(process.env.PDF_WORKER_CONCURRENCY ?? 2);
if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error("PDF_WORKER_CONCURRENCY must be a positive integer.");
}

const worker = createPdfQueueWorker({ concurrency });

let shuttingDown = false;
async function shutdown(signal) {
    if (shuttingDown) {
        return;
    }
    shuttingDown = true;
    clearInterval(metricsInterval);
    logger.info("pdf.worker.shutdown", { signal });
    try {
        await worker.close();
        await prisma.$disconnect();
        await closeObjectStorage();
    } catch (error) {
        logger.error("pdf.worker.shutdown.failed", {
            error: error?.message,
        });
        process.exitCode = 1;
    }
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
console.info("PDF worker started.", { concurrency });

const metricsInterval = setInterval(() => {
    getPdfQueueMetrics().catch((error) => {
        logger.warn("pdf.queue.metrics.failed", {
            error: error?.message,
        });
    });
    getPdfDeadLetterQueueMetrics().catch((error) => {
        logger.warn("pdf.dead_letter_queue.metrics.failed", {
            error: error?.message,
        });
    });
}, 60_000);
metricsInterval.unref();
