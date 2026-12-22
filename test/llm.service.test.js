import assert from "node:assert/strict";
import test from "node:test";
import {
    createTimeoutSignal,
    invokeWithFallback,
} from "../src/services/llm.service.js";

test("AI timeout signal aborts only after the configured timeout", async () => {
    const timeout = createTimeoutSignal(undefined, 5);

    await new Promise((resolve) => setTimeout(resolve, 15));

    assert.equal(timeout.timedOut(), true);
    assert.equal(timeout.signal.aborted, true);
    timeout.cancel();
});

test("invokeWithFallback retries after a timed-out primary model", async () => {
    const previousTimeout = process.env.GEMINI_REQUEST_TIMEOUT_MS;
    process.env.GEMINI_REQUEST_TIMEOUT_MS = "5";
    const requests = [];
    const models = [
        {
            async invoke(_messages, options) {
                requests.push("primary");
                await new Promise((resolve) => {
                    options.signal.addEventListener("abort", resolve, {
                        once: true,
                    });
                });
                throw options.signal.reason;
            },
        },
        {
            async invoke() {
                requests.push("fallback");
                return { content: "fallback answer" };
            },
        },
    ];

    const response = await invokeWithFallback([], models);

    assert.equal(response.content, "fallback answer");
    assert.deepEqual(requests, ["primary", "fallback"]);
    if (previousTimeout) {
        process.env.GEMINI_REQUEST_TIMEOUT_MS = previousTimeout;
    } else {
        delete process.env.GEMINI_REQUEST_TIMEOUT_MS;
    }
});

test("invokeWithFallback retries with the secondary model after a temporary error", async () => {
    const requests = [];
    const response = { content: "answer" };
    const models = [
        {
            async invoke() {
                requests.push("primary");
                throw Object.assign(new Error("overloaded"), { status: 503 });
            },
        },
        {
            async invoke() {
                requests.push("fallback");
                return response;
            },
        },
    ];

    assert.equal(await invokeWithFallback([], models), response);
    assert.deepEqual(requests, ["primary", "fallback"]);
});

test("invokeWithFallback returns a clear temporary-unavailable error after both models fail", async () => {
    const models = [
        { async invoke() { throw Object.assign(new Error("overloaded"), { status: 503 }); } },
        { async invoke() { throw Object.assign(new Error("rate limited"), { status: 429 }); } },
    ];

    await assert.rejects(
        invokeWithFallback([], models),
        (error) =>
            error.statusCode === 503 &&
            error.message === "The AI service is temporarily busy. Please try again shortly.",
    );
});

test("invokeWithFallback does not retry non-temporary provider errors", async () => {
    let fallbackCalled = false;
    const models = [
        {
            async invoke() {
                throw Object.assign(new Error("invalid model"), { status: 404 });
            },
        },
        {
            async invoke() {
                fallbackCalled = true;
            },
        },
    ];

    await assert.rejects(invokeWithFallback([], models), { message: "invalid model" });
    assert.equal(fallbackCalled, false);
});

test("invokeWithFallback passes the abort signal and does not retry an aborted request", async () => {
    const controller = new AbortController();
    controller.abort();
    let receivedSignal;
    let fallbackCalled = false;
    const models = [
        {
            async invoke(_messages, options) {
                receivedSignal = options.signal;
                throw new DOMException("Aborted", "AbortError");
            },
        },
        {
            async invoke() {
                fallbackCalled = true;
            },
        },
    ];

    await assert.rejects(invokeWithFallback([], models, controller.signal), {
        name: "AbortError",
    });
    assert.equal(receivedSignal.aborted, true);
    assert.equal(fallbackCalled, false);
});
