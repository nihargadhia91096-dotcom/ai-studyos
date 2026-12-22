import { UnrecoverableError } from "bullmq";
import { PDFParse } from "pdf-parse";
import { splitText } from "./chunk.service.js";

async function extractPdfChunks(buffer) {
    if (!buffer.subarray(0, 1024).includes(Buffer.from("%PDF-"))) {
        throw new UnrecoverableError("The uploaded file is not a valid PDF.");
    }

    const parser = new PDFParse({ data: buffer });
    try {
        const pdfData = await parser.getText();
        const chunks = [];
        for (const page of pdfData.pages) {
            const pageChunks = await splitText(page.text);
            for (const text of pageChunks) {
                chunks.push({
                    text,
                    page: page.num,
                    chunkIndex: chunks.length,
                });
            }
        }

        if (chunks.length === 0) {
            throw new UnrecoverableError(
                "The PDF contains no extractable text.",
            );
        }

        return {
            chunks,
            totalPages: pdfData.total,
        };
    } catch (error) {
        if (error instanceof UnrecoverableError) {
            throw error;
        }
        throw new UnrecoverableError("The PDF could not be parsed.");
    } finally {
        try {
            await parser.destroy();
        } catch (error) {
            console.warn("PDF parser cleanup failed:", error.message);
        }
    }
}

function createPdfProcessor({
    documents,
    getObjectBuffer,
    deleteVectorDocument,
    storeChunks,
    extractChunks = extractPdfChunks,
}) {
    return async function processPdf(job) {
        const { documentId, ownerClerkId, storageKey } = job.data || {};
        let document;

        try {
            if (
                typeof documentId !== "string" ||
                typeof ownerClerkId !== "string" ||
                typeof storageKey !== "string"
            ) {
                throw new UnrecoverableError(
                    "The queued PDF document could not be verified.",
                );
            }

            const queuedDocument =
                await documents.getDocumentById(documentId);
            if (
                !queuedDocument ||
                queuedDocument.ownerClerkId !== ownerClerkId ||
                queuedDocument.storageKey !== storageKey
            ) {
                throw new UnrecoverableError(
                    "The queued PDF document could not be verified.",
                );
            }
            document = queuedDocument;
            if (document.status === "DELETING") {
                await deleteVectorDocument(document.ownerClerkId, document.id);
                return { documentId: document.id, status: "DELETING" };
            }
            if (document.status === "READY") {
                return { documentId, status: "READY" };
            }

            await documents.updateDocumentStatus({
                id: document.id,
                status: "PROCESSING",
            });

            const buffer = await getObjectBuffer(document.storageKey);
            const { chunks, totalPages } = await extractChunks(buffer);
            const latestDocument = await documents.getDocumentById(document.id);
            if (!latestDocument || latestDocument.status === "DELETING") {
                await deleteVectorDocument(document.ownerClerkId, document.id);
                return { documentId: document.id, status: "DELETING" };
            }
            await deleteVectorDocument(document.ownerClerkId, document.id);
            await storeChunks(chunks, document.ownerClerkId, {
                source: document.originalName,
                filename: document.id,
                totalPages,
            });
            const documentBeforeReady = await documents.getDocumentById(document.id);
            if (!documentBeforeReady || documentBeforeReady.status === "DELETING") {
                await deleteVectorDocument(document.ownerClerkId, document.id);
                return { documentId: document.id, status: "DELETING" };
            }
            await documents.updateDocumentStatus({
                id: document.id,
                status: "READY",
                totalPages,
                totalChunks: chunks.length,
            });

            return { documentId: document.id, status: "READY" };
        } catch (error) {
            if (document) {
                let latestDocument = document;
                try {
                    latestDocument =
                        (await documents.getDocumentById(document.id)) || document;
                } catch (statusError) {
                    console.error("Could not verify PDF deletion state:", {
                        documentId: document.id,
                        error: statusError.message,
                    });
                }

                try {
                    await deleteVectorDocument(
                        document.ownerClerkId,
                        document.id,
                    );
                } catch (cleanupError) {
                    console.error("Could not remove incomplete PDF vectors:", {
                        documentId: document.id,
                        error: cleanupError.message,
                    });
                }

                const attempts = Number(job.opts?.attempts) || 1;
                const finalAttempt =
                    error instanceof UnrecoverableError ||
                    (Number(job.attemptsMade) || 0) + 1 >= attempts;
                if (latestDocument.status !== "DELETING") {
                    try {
                        await documents.updateDocumentStatus({
                            id: document.id,
                            status: finalAttempt ? "FAILED" : "QUEUED",
                            failureMessage: finalAttempt
                                ? error instanceof UnrecoverableError
                                    ? "This PDF could not be processed. Check that it contains selectable text."
                                    : "PDF processing failed after retries. Please upload it again."
                                : null,
                        });
                    } catch (statusError) {
                        console.error("Could not update PDF job status:", {
                            documentId: document.id,
                            error: statusError.message,
                        });
                    }
                }
            }

            throw error;
        }
    };
}

export { createPdfProcessor, extractPdfChunks };
