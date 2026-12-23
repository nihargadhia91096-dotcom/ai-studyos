import { getAuth } from "@clerk/express";
import express from "express";
import multer from "multer";
import { randomUUID } from "node:crypto";
import { createReadStream, mkdirSync } from "node:fs";
import { unlink } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateAnswer, streamAnswer } from "../services/llm.service.js";
import { getCachedAnswer, setCachedAnswer } from "../services/cache.service.js";
import {
    deleteDocument,
    searchChunks,
} from "../services/chroma.service.js";
import {
    deleteObject,
    putObject,
} from "../services/object-storage.service.js";
import { enqueuePdfProcessing } from "../services/pdf-queue.service.js";
import { getRedisClient } from "../services/cache.service.js";
import { ragRequestsTotal } from "../services/metrics.service.js";
import { createRedisRateLimiter } from "../middleware/rate-limit.middleware.js";

const MAX_SEARCH_QUERY_LENGTH = 20_000;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const uploadDir = path.join(__dirname, "../../documents");
mkdirSync(uploadDir, { recursive: true });

const upload = multer({
    storage: multer.diskStorage({
        destination: uploadDir,
        filename: (req, file, callback) => callback(null, randomUUID()),
    }),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (req, file, callback) => {
        if (file.mimetype !== "application/pdf") {
            callback(new Error("Only PDF files are allowed."));
            return;
        }
        callback(null, true);
    },
});

let defaultDocumentServicePromise;
async function getDefaultDocumentService() {
    if (!defaultDocumentServicePromise) {
        defaultDocumentServicePromise = Promise.all([
            import("../services/prisma.service.js"),
            import("../services/pdf-document.service.js"),
        ])
            .then(([{ default: prisma }, { createPdfDocumentService }]) =>
                createPdfDocumentService(prisma),
            )
            .catch((error) => {
                defaultDocumentServicePromise = undefined;
                throw error;
            });
    }

    return defaultDocumentServicePromise;
}

function publicDocument(document) {
    return {
        id: document.id,
        originalName: document.originalName,
        status: document.status,
        totalPages: document.totalPages,
        totalChunks: document.totalChunks,
        failureMessage: document.failureMessage,
        createdAt: document.createdAt,
        updatedAt: document.updatedAt,
    };
}

function getApiRequestTimeoutMs() {
        const timeoutMs = Number(process.env.API_REQUEST_TIMEOUT_MS ?? 60_000);
        if (!Number.isInteger(timeoutMs) || timeoutMs < 1) {
            throw new Error("API_REQUEST_TIMEOUT_MS must be a positive integer.");
        }
        return timeoutMs;
}

function createRequestTimeout(res, timeoutMs = getApiRequestTimeoutMs()) {
        const controller = new AbortController();
        let timedOut = false;
        const timer = setTimeout(() => {
            timedOut = true;
            controller.abort(
                new DOMException("The request timed out.", "TimeoutError"),
            );
        }, timeoutMs);
        timer.unref?.();

        const clear = () => clearTimeout(timer);
        res.on("close", clear);

        return {
            controller,
            timedOut: () => timedOut,
            clear,
        };
}

function validateHistory(history) {
    if (!Array.isArray(history) || history.length > 20) {
        return "History must be an array with at most 20 messages.";
    }

    for (const message of history) {
        if (
            !message ||
            typeof message !== "object" ||
            !["user", "assistant"].includes(message.role) ||
            typeof message.content !== "string" ||
            message.content.length > 20_000
        ) {
            return "History contains an invalid message.";
        }
    }

    return null;
}

function validateQuery(query) {
    if (typeof query !== "string" || !query.trim()) {
        return "Please provide a search query.";
    }
    if (query.trim().length > MAX_SEARCH_QUERY_LENGTH) {
        return `Search query must be at most ${MAX_SEARCH_QUERY_LENGTH} characters.`;
    }

    return null;
}

function parsePdfUpload(req, res, next) {
    upload.single("pdf")(req, res, (error) => {
        if (!error) {
            next();
            return;
        }

        const statusCode =
            error instanceof multer.MulterError &&
            error.code === "LIMIT_FILE_SIZE"
                ? 413
                : 400;
        res.status(statusCode).json({
            success: false,
            message:
                statusCode === 413
                    ? "The PDF must be 10 MB or smaller."
                    : error.message,
        });
    });
}

function createPdfRouter({
    getClerkId = (req) => getAuth(req).userId,
    getDocumentService = getDefaultDocumentService,
    getRateLimitClient = getRedisClient,
    uploadObject = putObject,
    enqueueProcessing = enqueuePdfProcessing,
    removeObject = deleteObject,
    removeVectorDocument = deleteDocument,
    findChunks = searchChunks,
    generate = generateAnswer,
    stream = streamAnswer,
    getAnswerCache = getCachedAnswer,
    setAnswerCache = setCachedAnswer,
} = {}) {
    const router = express.Router();
    const uploadLimiter = createRedisRateLimiter({
        getClient: getRateLimitClient,
        keyPrefix: "studyos:ratelimit:pdf-upload",
        limit: Number(process.env.PDF_UPLOAD_RATE_LIMIT ?? 10),
        windowSeconds: Number(process.env.PDF_UPLOAD_RATE_WINDOW_SECONDS ?? 60),
    });
    const searchLimiter = createRedisRateLimiter({
        getClient: getRateLimitClient,
        keyPrefix: "studyos:ratelimit:pdf-search",
        limit: Number(process.env.PDF_SEARCH_RATE_LIMIT ?? 30),
        windowSeconds: Number(process.env.PDF_SEARCH_RATE_WINDOW_SECONDS ?? 60),
    });

    router.use((req, res, next) => {
        let clerkId;
        try {
            clerkId = getClerkId(req);
        } catch {
            clerkId = null;
        }

        if (typeof clerkId !== "string" || !clerkId.trim()) {
            return res.status(401).json({
                success: false,
                message: "Authentication is required.",
            });
        }

        req.clerkId = clerkId.trim();
        return next();
    });

    router.post("/upload", uploadLimiter, parsePdfUpload, async (req, res) => {
        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: "Please upload a PDF file.",
            });
        }

        let document;
        let objectStored = false;
        let documentService;
        try {
            const originalName = req.file.originalname
                .split(/[\\/]/)
                .pop()
                .trim();
            if (!originalName || originalName.length > 255) {
                return res.status(400).json({
                    success: false,
                    message: "The PDF filename must be between 1 and 255 characters.",
                });
            }

            const documentId = randomUUID();
            const storageKey = `documents/${documentId}.pdf`;
            documentService = await getDocumentService();
            document = await documentService.createDocument({
                id: documentId,
                ownerClerkId: req.clerkId,
                originalName,
                storageKey,
            });

            await uploadObject({
                key: storageKey,
                body: createReadStream(req.file.path),
                contentLength: req.file.size,
                contentType: "application/pdf",
            });
            objectStored = true;

            await enqueueProcessing({
                documentId,
                ownerClerkId: req.clerkId,
                storageKey,
                requestId: req.requestId,
            });

            return res.status(202).json({
                success: true,
                message: "PDF queued for processing.",
                document: publicDocument(document),
            });
        } catch (error) {
            console.error("Could not queue uploaded PDF:", {
                documentId: document?.id,
                error: error.message,
            });

            if (documentService && document) {
                try {
                    await documentService.updateDocumentStatus({
                        id: document.id,
                        status: "FAILED",
                        failureMessage:
                            "PDF processing could not be queued. Please try again.",
                    });
                } catch (statusError) {
                    console.error("Could not mark PDF upload as failed:", {
                        documentId: document.id,
                        error: statusError.message,
                    });
                }
            }

            if (objectStored && document) {
                try {
                    await removeObject(document.storageKey);
                } catch (cleanupError) {
                    console.error("Could not clean up queued PDF object:", {
                        documentId: document.id,
                        error: cleanupError.message,
                    });
                }
            }

            const statusCode = document ? 503 : 500;
            return res.status(statusCode).json({
                success: false,
                message:
                    statusCode === 503
                        ? "PDF processing is temporarily unavailable. Please try again."
                        : "The PDF could not be uploaded.",
            });
        } finally {
            try {
                await unlink(req.file.path);
            } catch (error) {
                if (error.code !== "ENOENT") {
                    console.warn("Temporary PDF cleanup failed:", error.message);
                }
            }
        }
    });

    router.get("/documents", async (req, res) => {
        try {
            const page = req.query?.page == null ? 1 : Number(req.query.page);
            const limit =
                req.query?.limit == null ? 20 : Number(req.query.limit);
            const result = await (
                await getDocumentService()
            ).listDocuments(req.clerkId, { page, limit });
            return res.status(200).json({
                success: true,
                documents: result.documents.map(publicDocument),
                pagination: result.pagination,
            });
        } catch (error) {
            console.error("Could not list PDF documents:", error.message);
            return res.status(500).json({
                success: false,
                message: "Could not load your documents.",
            });
        }
    });

    router.get("/documents/:documentId", async (req, res) => {
        try {
            const document = await (
                await getDocumentService()
            ).getOwnedDocument(req.clerkId, req.params.documentId);
            if (!document) {
                return res.status(404).json({
                    success: false,
                    message: "Document not found.",
                });
            }
            return res.status(200).json({
                success: true,
                document: publicDocument(document),
            });
        } catch (error) {
            console.error("Could not load PDF document:", error.message);
            return res.status(500).json({
                success: false,
                message: "Could not load the document.",
            });
        }
    });

    router.delete("/documents/:documentId", async (req, res) => {
        try {
            const service = await getDocumentService();
            const document = await service.getOwnedDocument(
                req.clerkId,
                req.params.documentId,
            );
            if (!document) {
                return res.status(404).json({
                    success: false,
                    message: "Document not found.",
                });
            }

            await service.markOwnedDocumentDeleting(
                req.clerkId,
                document.id,
            );
            await removeVectorDocument(req.clerkId, document.id);
            await removeObject(document.storageKey);
            await service.deleteOwnedDocument(req.clerkId, document.id);
            return res.status(204).send();
        } catch (error) {
            console.error("Could not delete PDF document:", error.message);
            return res.status(500).json({
                success: false,
                message: "Could not delete the document.",
            });
        }
    });

    router.post("/search/stream", searchLimiter, async (req, res) => {
        const { query, k = 3, filename, history = [] } = req.body || {};
        const queryError = validateQuery(query);
        if (queryError) {
            return res.status(400).json({
                success: false,
                message: queryError,
            });
        }
        const resultCount = Number(k);
        if (!Number.isInteger(resultCount) || resultCount < 1 || resultCount > 10) {
            return res.status(400).json({
                success: false,
                message: "k must be an integer between 1 and 10.",
            });
        }
        const historyError = validateHistory(history);
        if (historyError) {
            return res.status(400).json({
                success: false,
                message: historyError,
            });
        }
        if (filename != null && typeof filename !== "string") {
            return res.status(400).json({
                success: false,
                message: "filename must be a string.",
            });
        }

        const startedAt = performance.now();
        const requestTimeout = createRequestTimeout(res);
        const abortController = requestTimeout.controller;
        res.on("close", () => {
            if (!res.writableEnded) {
                abortController.abort();
            }
        });
        try {
            const readyDocumentIds = await (
                await getDocumentService()
            ).listReadyDocumentIds(req.clerkId);
            const results = readyDocumentIds.length
                ? await findChunks(
                      query.trim(),
                      resultCount,
                      req.clerkId,
                      filename || null,
                      readyDocumentIds,
                  )
                : [];
            const sources = results.map((doc, index) => ({
                sourceId: index + 1,
                filename: doc.metadata.filename,
                originalName: doc.metadata.source,
                page: doc.metadata.page ?? null,
                chunkIndex: doc.metadata.chunkIndex,
                content: doc.pageContent,
            }));
            const context = results
                .map((doc, index) => `Source ${index + 1}:\n${doc.pageContent}`)
                .join("\n\n");

            res.status(200);
            res.set({
                "Content-Type": "text/event-stream; charset=utf-8",
                "Cache-Control": "no-cache, no-transform",
                Connection: "keep-alive",
                "X-Accel-Buffering": "no",
            });
            res.flushHeaders?.();
            const send = (event, data) =>
                res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
            send("sources", sources);

            if (!results.length) {
                ragRequestsTotal.inc({
                    mode: "stream",
                    cached: "false",
                    status: "no_context",
                });
                send("done", {
                    answer:
                        "No relevant information was found in the uploaded documents.",
                    cached: false,
                });
                requestTimeout.clear();
                return res.end();
            }

            const cacheInput = {
                ownerId: req.clerkId,
                query: query.trim(),
                filename,
                history,
                context,
            };
            const cached = await getAnswerCache(cacheInput);
            if (cached?.answer) {
                ragRequestsTotal.inc({
                    mode: "stream",
                    cached: "true",
                    status: "success",
                });
                for (const token of cached.answer.match(/.{1,32}/gs) || []) {
                    send("token", token);
                }
                send("done", {
                    answer: cached.answer,
                    cached: true,
                    retrievalMs: Math.round(performance.now() - startedAt),
                });
                requestTimeout.clear();
                return res.end();
            }

            const generationStartedAt = performance.now();
            const answerStream = await stream(
                query.trim(),
                context,
                history,
                abortController.signal,
            );
            let answer = "";
            for await (const chunk of answerStream) {
                if (res.writableEnded) {
                    break;
                }
                const token =
                    typeof chunk.content === "string" ? chunk.content : "";
                if (token) {
                    answer += token;
                    send("token", token);
                }
            }
            await setAnswerCache(cacheInput, { answer });
            ragRequestsTotal.inc({
                mode: "stream",
                cached: "false",
                status: "success",
            });
            console.info("RAG stream timings", {
                retrievalMs: Math.round(generationStartedAt - startedAt),
                generationMs: Math.round(performance.now() - generationStartedAt),
                totalMs: Math.round(performance.now() - startedAt),
                cached: false,
                retrievedChunks: results.length,
            });
            send("done", { answer, cached: false });
            requestTimeout.clear();
            return res.end();
        } catch (error) {
            requestTimeout.clear();
            ragRequestsTotal.inc({
                mode: "stream",
                cached: "false",
                status: error.statusCode === 503 ? "unavailable" : "error",
            });
            if (abortController.signal.aborted) {
                if (
                    requestTimeout.timedOut() &&
                    !res.writableEnded
                ) {
                    if (!res.headersSent) {
                        return res.status(504).json({
                            success: false,
                            message: "The AI response took too long. Please try again.",
                        });
                    }
                    res.write(
                        `event: error\ndata: ${JSON.stringify({
                            message: "The AI response took too long. Please try again.",
                        })}\n\n`,
                    );
                    return res.end();
                }
                return;
            }
            console.error("RAG streaming error:", error);
            if (!res.headersSent) {
                const statusCode = error.statusCode === 503 ? 503 : 500;
                return res.status(statusCode).json({
                    success: false,
                    message:
                        statusCode === 503
                            ? error.message
                            : "Failed to generate an answer.",
                });
            }
            const message =
                error.statusCode === 503
                    ? error.message
                    : "Failed to generate an answer.";
            res.write(
                `event: error\ndata: ${JSON.stringify({ message })}\n\n`,
            );
            return res.end();
        }
    });

    router.post("/search", searchLimiter, async (req, res) => {
        const { query, k = 3, filename, history = [] } = req.body || {};
        const queryError = validateQuery(query);
        if (queryError) {
            return res.status(400).json({
                success: false,
                message: queryError,
            });
        }
        const resultCount = Number(k);
        if (!Number.isInteger(resultCount) || resultCount < 1 || resultCount > 10) {
            return res.status(400).json({
                success: false,
                message: "k must be an integer between 1 and 10.",
            });
        }
        const historyError = validateHistory(history);
        if (historyError) {
            return res.status(400).json({
                success: false,
                message: historyError,
            });
        }
        if (filename != null && typeof filename !== "string") {
            return res.status(400).json({
                success: false,
                message: "filename must be a string.",
            });
        }

        const requestTimeout = createRequestTimeout(res);
        const abortController = requestTimeout.controller;
        res.on("close", () => {
            if (!res.writableEnded) {
                abortController.abort();
            }
        });

        try {
            const readyDocumentIds = await (
                await getDocumentService()
            ).listReadyDocumentIds(req.clerkId);
            const retrievalStartedAt = performance.now();
            const results = readyDocumentIds.length
                ? await findChunks(
                      query.trim(),
                      resultCount,
                      req.clerkId,
                      filename || null,
                      readyDocumentIds,
                  )
                : [];
            const retrievalMs = Math.round(performance.now() - retrievalStartedAt);
            if (!results.length) {
                requestTimeout.clear();
                ragRequestsTotal.inc({
                    mode: "search",
                    cached: "false",
                    status: "no_context",
                });
                return res.status(200).json({
                    success: true,
                    query: query.trim(),
                    answer:
                        "No relevant information was found in the uploaded documents.",
                    sources: [],
                });
            }

            const context = results
                .map((doc, index) => `Source ${index + 1}:\n${doc.pageContent}`)
                .join("\n\n");
            const sources = results.map((doc, index) => ({
                sourceId: index + 1,
                filename: doc.metadata.filename,
                originalName: doc.metadata.source,
                page: doc.metadata.page ?? null,
                chunkIndex: doc.metadata.chunkIndex,
                content: doc.pageContent,
            }));
            const cacheInput = {
                ownerId: req.clerkId,
                query: query.trim(),
                filename,
                history,
                context,
            };
            const cached = await getAnswerCache(cacheInput);
            if (cached?.answer) {
                requestTimeout.clear();
                ragRequestsTotal.inc({
                    mode: "search",
                    cached: "true",
                    status: "success",
                });
                return res.status(200).json({
                    success: true,
                    query: query.trim(),
                    answer: cached.answer,
                    sources,
                });
            }

            const generationStartedAt = performance.now();
            const answer = await generate(
                query.trim(),
                context,
                history,
                abortController.signal,
            );
            await setAnswerCache(cacheInput, { answer });
            console.info("RAG request timings", {
                retrievalMs,
                generationMs: Math.round(performance.now() - generationStartedAt),
                totalMs: Math.round(performance.now() - retrievalStartedAt),
                retrievedChunks: results.length,
            });

            requestTimeout.clear();
            ragRequestsTotal.inc({
                mode: "search",
                cached: "false",
                status: "success",
            });
            return res.status(200).json({
                success: true,
                query: query.trim(),
                answer,
                sources,
            });
        } catch (error) {
            requestTimeout.clear();
            ragRequestsTotal.inc({
                mode: "search",
                cached: "false",
                status: error.statusCode === 503 ? "unavailable" : "error",
            });
            console.error("RAG search error:", error);
            if (abortController.signal.aborted) {
                if (requestTimeout.timedOut() && !res.writableEnded) {
                    return res.status(504).json({
                        success: false,
                        message: "The AI response took too long. Please try again.",
                    });
                }
                return;
            }
            if (error?.name === "TimeoutError" || error?.name === "AbortError") {
                return res.status(504).json({
                    success: false,
                    message: "The AI response took too long. Please try again.",
                });
            }
            const statusCode = error.statusCode === 503 ? 503 : 500;
            return res.status(statusCode).json({
                success: false,
                message:
                    statusCode === 503
                        ? error.message
                        : "Failed to generate an answer.",
            });
        }
    });

    return router;
}

export {
    createPdfRouter,
    createRequestTimeout,
    getApiRequestTimeoutMs,
    validateHistory,
    validateQuery,
};
export default createPdfRouter();
