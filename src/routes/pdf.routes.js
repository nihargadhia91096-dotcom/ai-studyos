import express from "express";
import multer from "multer";
import fs from "node:fs";
import { readFile, unlink } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PDFParse } from "pdf-parse";
import { generateAnswer, streamAnswer } from "../services/llm.service.js";
import { getCachedAnswer, setCachedAnswer } from "../services/cache.service.js";
import { splitText } from "../services/chunk.service.js";
import {
    storeChunks,
    searchChunks,
    deleteDocument,
} from "../services/chroma.service.js";

const router = express.Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const uploadDir = path.join(__dirname, "../../documents");

if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
        cb(null, `${Date.now()}-${file.originalname}`);
    }
});

const upload = multer({
    storage,
    limits: {
        fileSize: 10 * 1024 * 1024
    },
    fileFilter: (req, file, cb) => {
        if (file.mimetype === "application/pdf") {
            cb(null, true);
        } else {
            cb(new Error("Only PDF files are allowed."));
        }
    }
});

router.post("/upload", upload.single("pdf"), async (req, res) => {
    let parser;

    try {
        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: "Please upload a PDF file."
            });
        }

        const uploadStartedAt = performance.now();
        const dataBuffer = await readFile(req.file.path);

        parser = new PDFParse({ data: dataBuffer });
        const pdfData = await parser.getText();

        // Pages are independent; split them concurrently rather than awaiting
        // one page at a time. Preserve page order and a global chunk index.
        const pageChunks = await Promise.all(
            pdfData.pages.map(async (page) => ({
                page: page.num,
                chunks: await splitText(page.text),
            })),
        );

        const chunks = [];
        let chunkIndex = 0;
        for (const page of pageChunks) {
            for (const text of page.chunks) {
                chunks.push({ text, page: page.page, chunkIndex: chunkIndex++ });
            }
        }

        console.log(`PDF split into ${chunks.length} chunks`);

        if (chunks.length === 0) {
            return res.status(400).json({
                success: false,
                message: "No extractable text was found in the PDF."
            });
        }
        await deleteDocument(req.file.originalname);
     const storedChunks = await storeChunks(chunks, {
    source: req.file.originalname,
    filename: req.file.filename,
    totalPages: pdfData.total,
});

        return res.status(200).json({
            success: true,
            message: "PDF uploaded, processed, embedded, and stored successfully.",
            filename: req.file.originalname,
            storageFilename: req.file.filename,
            totalPages: pdfData.total,
            totalChunks: chunks.length,
            storedChunks,
            processingTimeMs: Math.round(performance.now() - uploadStartedAt),
        });

    } catch (error) {
        console.error("PDF processing error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to process and store PDF.",
            error: error.message
        });

    } finally {
        if (parser) {
            await parser.destroy();
        }
        // The original PDF is no longer needed after extraction and indexing.
        // Ignore cleanup errors so they do not mask the API response.
        if (req.file?.path) {
            await unlink(req.file.path).catch(() => {});
        }
    }
});
// SSE endpoint: sends source metadata first, then answer tokens as Gemini emits them.
router.post("/search/stream", async (req, res) => {
    const { query, k = 3, filename, history = [] } = req.body || {};
    if (typeof query !== "string" || !query.trim()) {
        return res.status(400).json({ success: false, message: "Please provide a search query." });
    }
    const resultCount = Number(k);
    if (!Number.isInteger(resultCount) || resultCount < 1 || resultCount > 10) {
        return res.status(400).json({ success: false, message: "k must be an integer between 1 and 10." });
    }
    if (!Array.isArray(history)) {
        return res.status(400).json({ success: false, message: "History must be an array." });
    }

    const startedAt = performance.now();
    try {
        const results = await searchChunks(query.trim(), resultCount, filename || null);
        const sources = results.map((doc, index) => ({
            sourceId: index + 1, filename: doc.metadata.filename,
            originalName: doc.metadata.source, page: doc.metadata.page ?? null,
            chunkIndex: doc.metadata.chunkIndex, content: doc.pageContent,
        }));
        const context = results.map((doc, index) => `Source ${index + 1}:\n${doc.pageContent}`).join("\n\n");

        res.status(200);
        res.set({ "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
        res.flushHeaders?.();
        const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        send("sources", sources);

        if (!results.length) {
            send("done", { answer: "No relevant information was found in the uploaded documents.", cached: false });
            return res.end();
        }

        const cacheInput = { query: query.trim(), filename, history };
        const cached = await getCachedAnswer(cacheInput);
        let answer = "";
        if (cached?.answer) {
            answer = cached.answer;
            // Cached responses are emitted immediately; caching reduces provider work, not retrieval time.
            for (const token of answer.match(/.{1,32}/gs) || []) send("token", token);
            send("done", { answer, cached: true, retrievalMs: Math.round(performance.now() - startedAt) });
            return res.end();
        }

        const generationStartedAt = performance.now();
        const stream = await streamAnswer(query.trim(), context, history);
        for await (const chunk of stream) {
            if (res.writableEnded) break;
            const token = typeof chunk.content === "string" ? chunk.content : "";
            if (token) { answer += token; send("token", token); }
        }
        await setCachedAnswer(cacheInput, { answer });
        console.info("RAG stream timings", {
            retrievalMs: Math.round(generationStartedAt - startedAt),
            generationMs: Math.round(performance.now() - generationStartedAt),
            totalMs: Math.round(performance.now() - startedAt), cached: false,
            retrievedChunks: results.length,
        });
        send("done", { answer, cached: false });
        return res.end();
    } catch (error) {
        console.error("RAG streaming error:", error);
        if (!res.headersSent) return res.status(500).json({ success: false, message: "Failed to generate an answer." });
        res.write(`event: error\ndata: ${JSON.stringify({ message: "Failed to generate an answer." })}\n\n`);
        return res.end();
    }
});

router.post("/search", async (req, res) => {
    try {
       const { query, k = 3, filename, history = [] } = req.body;

        // Validate the question
        if (typeof query !== "string" || !query.trim()) {
            return res.status(400).json({
                success: false,
                message: "Please provide a search query.",
            });
        }

        // Validate the number of chunks to retrieve
        const resultCount = Number(k);

        if (
            !Number.isInteger(resultCount) ||
            resultCount < 1 ||
            resultCount > 10
        ) {
            return res.status(400).json({
                success: false,
                message: "k must be an integer between 1 and 10.",
            });
        }

        const retrievalStartedAt = performance.now();
        const results = await searchChunks(query.trim(), resultCount, filename || null);
        const retrievalMs = Math.round(performance.now() - retrievalStartedAt);

        if (results.length === 0) {
            return res.status(200).json({
                success: true,
                query: query.trim(),
                answer: "No relevant information was found in the uploaded documents.",
                sources: [],
            });
        }

        // Step 2: Combine the retrieved chunks into context
        const context = results
            .map((doc, index) => {
                return `Source ${index + 1}:\n${doc.pageContent}`;
            })
            .join("\n\n");

        // Step 3: Generate an answer using Gemini
        const generationStartedAt = performance.now();
        const answer = await generateAnswer(query.trim(), context, history);
        const generationMs = Math.round(performance.now() - generationStartedAt);
        console.info("RAG request timings", {
            retrievalMs,
            generationMs,
            totalMs: retrievalMs + generationMs,
            retrievedChunks: results.length,
        });

        // Step 4: Return the answer and its sources
        return res.status(200).json({
            success: true,
            query: query.trim(),
            answer,
         sources: results.map((doc, index) => ({
    sourceId: index + 1,
    filename: doc.metadata.filename,
    originalName: doc.metadata.source,
    page: doc.metadata.page ?? null,
    chunkIndex: doc.metadata.chunkIndex,
    content: doc.pageContent,
})),
        });
    } catch (error) {
        console.error("RAG search error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to generate an answer.",
            error: error.message,
        });
    }
});
export default router;
