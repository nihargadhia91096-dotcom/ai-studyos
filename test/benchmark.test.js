import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import {
    calculatePercentile,
    runBenchmark,
    summarizeMeasurements,
} from "../src/scripts/benchmark.js";

test("benchmark percentile and summary use measured values", () => {
    const values = [10, 20, 30, 40, 50];

    assert.equal(calculatePercentile(values, 95), 50);
    assert.deepEqual(summarizeMeasurements(values), {
        count: 5,
        minMs: 10,
        averageMs: 30,
        p95Ms: 50,
        maxMs: 50,
    });
});

test("benchmark summary handles no measurements", () => {
    assert.deepEqual(summarizeMeasurements([]), {
        count: 0,
        minMs: null,
        averageMs: null,
        p95Ms: null,
        maxMs: null,
    });
});

test("benchmark runs liveness and concurrency checks against a local API", async () => {
    const server = createServer((req, res) => {
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ success: true }));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");

    try {
        const result = await runBenchmark({
            baseUrl: `http://127.0.0.1:${server.address().port}`,
            concurrency: 4,
            requests: 12,
            requestTimeoutMs: 1_000,
        });

        assert.equal(result.requestedRequests, 12);
        assert.equal(result.completedRequests, 12);
        assert.equal(result.statusCounts[200], 12);
        assert.equal(result.concurrency, 4);
        assert.equal(result.requestTimeoutMs, 1_000);
    } finally {
        server.close();
        await once(server, "close");
    }
});
