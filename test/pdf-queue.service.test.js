import assert from "node:assert/strict";
import test from "node:test";
import {
    checkPdfQueueAvailability,
    getPdfQueueMetrics,
    getQueueConnectionOptions,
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
