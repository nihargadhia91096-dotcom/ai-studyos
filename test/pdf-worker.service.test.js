import assert from "node:assert/strict";
import test from "node:test";
import { UnrecoverableError } from "bullmq";
import { createPdfProcessor } from "../src/services/pdf-worker.service.js";

function createDependencies(document, overrides = {}) {
    const calls = { status: [], deleted: [], stored: [] };
    const dependencies = {
        documents: {
            getDocumentById: async () => document,
            updateDocumentStatus: async (input) => calls.status.push(input),
        },
        getObjectBuffer: async () => Buffer.from("%PDF-test"),
        deleteVectorDocument: async (...args) => calls.deleted.push(args),
        storeChunks: async (...args) => calls.stored.push(args),
        extractChunks: async () => ({
            chunks: [{ text: "page text", page: 1, chunkIndex: 0 }],
            totalPages: 1,
        }),
        ...overrides,
    };
    return { calls, dependencies };
}

test("PDF worker stores chunks under the document owner and marks it ready", async () => {
    const document = {
        id: "document_a",
        ownerClerkId: "clerk_user_a",
        originalName: "notes.pdf",
        storageKey: "documents/document_a.pdf",
        status: "QUEUED",
    };
    const { calls, dependencies } = createDependencies(document);
    const processPdf = createPdfProcessor(dependencies);

    const result = await processPdf({
        data: {
            documentId: document.id,
            ownerClerkId: document.ownerClerkId,
            storageKey: document.storageKey,
        },
        opts: { attempts: 3 },
        attemptsMade: 0,
    });

    assert.deepEqual(calls.status.map(({ status }) => status), [
        "PROCESSING",
        "READY",
    ]);
    assert.deepEqual(calls.deleted, [["clerk_user_a", "document_a"]]);
    assert.deepEqual(calls.stored[0][1], "clerk_user_a");
    assert.deepEqual(calls.stored[0][2], {
        source: "notes.pdf",
        filename: "document_a",
        totalPages: 1,
    });
    assert.deepEqual(result, { documentId: "document_a", status: "READY" });
});

test("PDF worker does not change a document when the queued owner is wrong", async () => {
    const document = {
        id: "document_a",
        ownerClerkId: "clerk_user_a",
        originalName: "notes.pdf",
        storageKey: "documents/document_a.pdf",
        status: "QUEUED",
    };
    const { calls, dependencies } = createDependencies(document);
    const processPdf = createPdfProcessor(dependencies);

    await assert.rejects(
        processPdf({
            data: {
                documentId: document.id,
                ownerClerkId: "clerk_user_b",
                storageKey: document.storageKey,
            },
            opts: { attempts: 3 },
            attemptsMade: 0,
        }),
        UnrecoverableError,
    );
    assert.deepEqual(calls.status, []);
});

test("PDF worker removes partial vectors and requeues transient failures", async () => {
    const document = {
        id: "document_a",
        ownerClerkId: "clerk_user_a",
        originalName: "notes.pdf",
        storageKey: "documents/document_a.pdf",
        status: "QUEUED",
    };
    const { calls, dependencies } = createDependencies(document, {
        getObjectBuffer: async () => {
            throw new Error("temporary object storage failure");
        },
    });
    const processPdf = createPdfProcessor(dependencies);

    await assert.rejects(
        processPdf({
            data: {
                documentId: document.id,
                ownerClerkId: document.ownerClerkId,
                storageKey: document.storageKey,
            },
            opts: { attempts: 3 },
            attemptsMade: 0,
        }),
        /temporary object storage failure/,
    );

    assert.deepEqual(calls.status.map(({ status }) => status), [
        "PROCESSING",
        "QUEUED",
    ]);
    assert.deepEqual(calls.deleted, [["clerk_user_a", "document_a"]]);
});

test("PDF worker skips processing when a document is marked for deletion", async () => {
    const document = {
        id: "document_a",
        ownerClerkId: "clerk_user_a",
        originalName: "notes.pdf",
        storageKey: "documents/document_a.pdf",
        status: "DELETING",
    };
    const { calls, dependencies } = createDependencies(document);
    const processPdf = createPdfProcessor(dependencies);

    const result = await processPdf({
        data: {
            documentId: document.id,
            ownerClerkId: document.ownerClerkId,
            storageKey: document.storageKey,
        },
        opts: { attempts: 3 },
        attemptsMade: 0,
    });

    assert.deepEqual(result, {
        documentId: "document_a",
        status: "DELETING",
    });
    assert.deepEqual(calls.deleted, [["clerk_user_a", "document_a"]]);
    assert.deepEqual(calls.status, []);
    assert.deepEqual(calls.stored, []);
});
