import { Worker } from "bullmq";
import prisma from "./prisma.service.js";
import { createPdfDocumentService } from "./pdf-document.service.js";
import {
    enqueuePdfDeadLetter,
    getQueueConnectionOptions,
    PDF_QUEUE_NAME,
} from "./pdf-queue.service.js";
import { getObjectBuffer } from "./object-storage.service.js";
import { deleteDocument, storeChunks } from "./chroma.service.js";
import { createPdfProcessor } from "./pdf-worker.service.js";
import { logger } from "./logging.service.js";
import { pdfQueueJobsTotal } from "./metrics.service.js";

function createPdfQueueWorker({ concurrency = 2 } = {}) {
    if (!Number.isInteger(concurrency) || concurrency < 1) {
        throw new Error("PDF worker concurrency must be a positive integer.");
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
        // Connection failures are operational diagnostics. Do not log the
        // Redis URL because it can contain credentials.
        logger.error("pdf.worker.error", {
            error: error?.message || "PDF queue connection failed.",
            name: error?.name,
            code: error?.code,
            syscall: error?.syscall,
        });
    });

    return worker;
}

export { createPdfQueueWorker };
