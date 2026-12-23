import "dotenv/config";
import { fileURLToPath } from "node:url";

function calculatePercentile(values, percentile) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const index = Math.ceil((percentile / 100) * sorted.length) - 1;
    return sorted[Math.max(index, 0)];
}

function summarizeMeasurements(values) {
    if (!values.length) {
        return { count: 0, minMs: null, averageMs: null, p95Ms: null, maxMs: null };
    }

    const average =
        values.reduce((total, value) => total + value, 0) / values.length;
    return {
        count: values.length,
        minMs: Math.round(Math.min(...values) * 100) / 100,
        averageMs: Math.round(average * 100) / 100,
        p95Ms: calculatePercentile(values, 95),
        maxMs: Math.round(Math.max(...values) * 100) / 100,
    };
}

async function measureRequest(url, timeoutMs = 30_000) {
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1) {
        throw new Error("Benchmark request timeout must be a positive integer.");
    }

    const abortController = new AbortController();
    const timeout = setTimeout(() => abortController.abort(), timeoutMs);
    const startedAt = process.hrtime.bigint();
    try {
        const response = await fetch(url, { signal: abortController.signal });
        await response.arrayBuffer();
        const elapsedMs =
            Number(process.hrtime.bigint() - startedAt) / 1_000_000;
        return {
            status: response.status,
            elapsedMs,
        };
    } finally {
        clearTimeout(timeout);
    }
}

async function runBenchmark({
    baseUrl = process.env.BENCHMARK_API_URL || "http://localhost:5000",
    concurrency = Number(process.env.BENCHMARK_CONCURRENCY ?? 10),
    requests = Number(process.env.BENCHMARK_REQUESTS ?? 100),
    requestTimeoutMs = Number(
        process.env.BENCHMARK_REQUEST_TIMEOUT_MS ?? 30_000,
    ),
} = {}) {
    if (!Number.isInteger(concurrency) || concurrency < 1) {
        throw new Error("Benchmark concurrency must be a positive integer.");
    }
    if (!Number.isInteger(requests) || requests < 1) {
        throw new Error("Benchmark requests must be a positive integer.");
    }
    if (!Number.isInteger(requestTimeoutMs) || requestTimeoutMs < 1) {
        throw new Error("Benchmark request timeout must be a positive integer.");
    }

    const normalizedBaseUrl = baseUrl.replace(/\/+$/, "");
    const live = await measureRequest(
        `${normalizedBaseUrl}/api/health/live`,
        requestTimeoutMs,
    );
    const ready = await measureRequest(
        `${normalizedBaseUrl}/api/health/ready`,
        requestTimeoutMs,
    );

    if (live.status !== 200) {
        throw new Error(`Liveness endpoint returned HTTP ${live.status}.`);
    }
    if (ready.status !== 200) {
        throw new Error(`Readiness endpoint returned HTTP ${ready.status}.`);
    }

    let completed = 0;
    const timings = [];
    const statuses = new Map();
    const benchmarkStartedAt = process.hrtime.bigint();

    async function worker() {
        while (completed < requests) {
            const requestIndex = completed;
            completed += 1;
            try {
                const result = await measureRequest(
                    `${normalizedBaseUrl}/api/health/live`,
                    requestTimeoutMs,
                );
                timings.push(result.elapsedMs);
                statuses.set(
                    result.status,
                    (statuses.get(result.status) || 0) + 1,
                );
            } catch {
                statuses.set("network_error", (statuses.get("network_error") || 0) + 1);
            }

            if (requestIndex === 0) {
                continue;
            }
        }
    }

    await Promise.all(
        Array.from(
            { length: Math.min(concurrency, requests) },
            () => worker(),
        ),
    );

    const elapsedSeconds =
        Number(process.hrtime.bigint() - benchmarkStartedAt) / 1_000_000_000;
    const statusCounts = Object.fromEntries(statuses);

    return {
        baseUrl: normalizedBaseUrl,
        concurrency,
        requestTimeoutMs,
        requestedRequests: requests,
        completedRequests: timings.length + (statusCounts.network_error || 0),
        elapsedSeconds: Math.round(elapsedSeconds * 100) / 100,
        requestsPerSecond:
            elapsedSeconds > 0
                ? Math.round((requests / elapsedSeconds) * 100) / 100
                : null,
        statusCounts,
        livenessMs: live.elapsedMs,
        readinessMs: ready.elapsedMs,
        timings: summarizeMeasurements(timings),
    };
}

export {
    calculatePercentile,
    measureRequest,
    runBenchmark,
    summarizeMeasurements,
};

const isMainModule =
    process.argv[1] &&
    fileURLToPath(import.meta.url) === process.argv[1];

if (isMainModule) {
    runBenchmark()
        .then((result) => {
            console.log(JSON.stringify(result, null, 2));
        })
        .catch((error) => {
            console.error(error.message);
            process.exitCode = 1;
        });
}
