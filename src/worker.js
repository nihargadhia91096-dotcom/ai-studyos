import "dotenv/config";
import { Worker } from "bullmq";
import prisma from "./services/prisma.service.js";
import { createPdfDocumentService } from "./services/pdf-document.service.js";
import {
    enqueuePdfDeadLetter,
    getQueueConnectionOptions,
    PDF_QUEUE_NAME,
    getPdfDeadLetterQueueMetrics,
    getPdfQueueMetrics,
} from "./services/pdf-queue.service.js";
import {
    closeObjectStorage,
    getObjectBuffer,
} from "./services/object-storage.service.js";
import {
    deleteDocument,
    storeChunks,
} from "./services/chroma.service.js";
import { createPdfProcessor } from "./services/pdf-worker.service.js";
import { logger } from "./services/logging.service.js";
import { pdfQueueJobsTotal } from "./services/metrics.service.js";

const concurrency = Number(process.env.PDF_WORKER_CONCURRENCY ?? 2);
if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error("PDF_WORKER_CONCURRENCY must be a positive integer.");
}

const documents = createPdfDocumentService(prisma);
const processor = createPdfProcessor({
    documents,
    getObjectBuffer,
    deleteVectorDocument: deleteDocument,
    storeChunks,
});
const worker = new Worker(PDF_QUEUE_NAME, processor, {
    connection: getQueueConnectionOptions(),
    concurrency,
});

worker.on("completed", (job) => {
    pdfQueueJobsTotal.inc({ status: "completed" });
    logger.info("pdf.processing.completed", {
        jobId: job?.id,
        documentId: job?.data?.documentId,
        ownerClerkId: job?.data?.ownerClerkId,
        requestId: job?.data?.requestId,
    });
});
worker.on("failed", (job, error) => {
    pdfQueueJobsTotal.inc({ status: "failed" });
    logger.error("pdf.processing.failed", {
        jobId: job?.id,
        documentId: job?.data?.documentId,
        ownerClerkId: job?.data?.ownerClerkId,
        requestId: job?.data?.requestId,
        error: error?.message,
    });
    enqueuePdfDeadLetter(job, error).catch((deadLetterError) => {
        logger.error("pdf.dead_letter.enqueue.failed", {
            jobId: job?.id,
            documentId: job?.data?.documentId,
            requestId: job?.data?.requestId,
            error: deadLetterError?.message,
        });
    });
});
worker.on("error", (error) => {
    logger.error("pdf.worker.error", {
        error: error?.message,
    });
});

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
