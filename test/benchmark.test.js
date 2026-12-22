import assert from "node:assert/strict";
import test from "node:test";
import {
    calculatePercentile,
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
