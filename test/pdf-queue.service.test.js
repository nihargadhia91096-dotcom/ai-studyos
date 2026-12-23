import assert from "node:assert/strict";
import test from "node:test";
import {
    checkPdfQueueAvailability,
    enqueuePdfDeadLetter,
    getPdfDeadLetterQueueMetrics,
    getPdfQueueMetrics,
    getQueueConnectionOptions,
    isFinalPdfJobFailure,
} from "../src/services/pdf-queue.service.js";

test("queue connection parses Redis credentials and database", () => {
    assert.deepEqual(
        getQueueConnectionOptions("rediss://worker:secret@queue.example:6380/2"),
        {
            host: "queue.example",
            port: 6380,
            db: 2,
            username: "worker",
            password: "secret",
            tls: {},
            maxRetriesPerRequest: null,
        },
    );
});

test("queue connection rejects missing or unsupported Redis URLs", () => {
    assert.throws(() => getQueueConnectionOptions(""), /must be configured/);
    assert.throws(
        () => getQueueConnectionOptions("https://queue.example"),
        /redis:\/\/ or rediss:\/\//,
    );
});

test("PDF queue readiness uses BullMQ queue operations", async () => {
    let types;
    await checkPdfQueueAvailability({
        async getJobCounts(...jobTypes) {
            types = jobTypes;
            return { waiting: 0 };
        },
    });

    assert.deepEqual(types, ["waiting"]);
});

test("PDF queue metrics expose waiting and failure counts", async () => {
    const counts = await getPdfQueueMetrics({
        async getJobCounts(...types) {
            assert.deepEqual(types, [
                "waiting",
                "active",
                "completed",
                "failed",
                "delayed",
            ]);
            return {
                waiting: 2,
                active: 1,
                completed: 12,
                failed: 3,
                delayed: 0,
            };
        },
    });

    assert.deepEqual(counts, {
        waiting: 2,
        active: 1,
        completed: 12,
        failed: 3,
        delayed: 0,
    });
});

test("PDF queue identifies final attempts and unrecoverable failures", () => {
    assert.equal(
        isFinalPdfJobFailure(
            { opts: { attempts: 3 }, attemptsMade: 3 },
            new Error("retry exhausted"),
        ),
        true,
    );
    assert.equal(
        isFinalPdfJobFailure(
            { opts: { attempts: 3 }, attemptsMade: 1 },
            new Error("retry again"),
        ),
        false,
    );
    const unrecoverable = new Error("invalid PDF");
    unrecoverable.name = "UnrecoverableError";
    assert.equal(
        isFinalPdfJobFailure(
            { opts: { attempts: 3 }, attemptsMade: 1 },
            unrecoverable,
        ),
        true,
    );
});

test("PDF dead-letter queue metrics expose retained failure counts", async () => {
    const counts = await getPdfDeadLetterQueueMetrics({
        async getJobCounts(...types) {
            assert.deepEqual(types, [
                "waiting",
                "active",
                "completed",
                "failed",
                "delayed",
            ]);
            return {
                waiting: 2,
                active: 0,
                completed: 0,
                failed: 1,
                delayed: 0,
            };
        },
    });

    assert.equal(counts.waiting, 2);
    assert.equal(counts.failed, 1);
});

test("PDF dead-letter queue retains final failure context", async () => {
    let queuedName;
    let queuedPayload;
    let queuedOptions;
    const job = {
        id: "document-123",
        data: {
            documentId: "document-123",
            ownerClerkId: "user_123",
            requestId: "request-123",
        },
        opts: { attempts: 3 },
        attemptsMade: 3,
    };

    const queuedJob = await enqueuePdfDeadLetter(
        job,
        new Error("embedding failed"),
        {
            async add(name, payload, options) {
                queuedName = name;
                queuedPayload = payload;
                queuedOptions = options;
                return { id: "dead-letter-result" };
            },
        },
    );

    assert.equal(queuedName, "failed-pdf");
    assert.equal(queuedPayload.documentId, "document-123");
    assert.equal(queuedPayload.ownerClerkId, "user_123");
    assert.equal(queuedPayload.requestId, "request-123");
    assert.equal(queuedPayload.originalJobId, "document-123");
    assert.equal(queuedPayload.failedReason, "embedding failed");
    assert.equal(queuedPayload.attemptsMade, 3);
    assert.equal(typeof queuedPayload.failedAt, "string");
    assert.match(queuedOptions.jobId, /^dead-letter-document-123-/);
    assert.equal(queuedJob.id, "dead-letter-result");
});
