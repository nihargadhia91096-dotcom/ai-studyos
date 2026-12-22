import assert from "node:assert/strict";
import test from "node:test";
import { createRedisRateLimiter } from "../src/middleware/rate-limit.middleware.js";

function createResponse() {
    return {
        statusCode: 200,
        headers: {},
        body: undefined,
        setHeader(name, value) {
            this.headers[name] = value;
        },
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(body) {
            this.body = body;
            return this;
        },
    };
}

test("Redis rate limiter blocks a user after the configured limit", async () => {
    let count = 0;
    const client = {
        async eval() {
            count += 1;
            return count;
        },
        async ttl() {
            return 42;
        },
    };
    const limiter = createRedisRateLimiter({
        getClient: async () => client,
        keyPrefix: "studyos:ratelimit:test",
        limit: 2,
        windowSeconds: 60,
        getIdentity: (req) => req.clerkId,
    });
    const request = { clerkId: "clerk_user_a" };

    let firstContinued = false;
    await limiter(request, createResponse(), () => {
        firstContinued = true;
    });
    let secondContinued = false;
    await limiter(request, createResponse(), () => {
        secondContinued = true;
    });
    const thirdResponse = createResponse();
    let thirdContinued = false;
    await limiter(request, thirdResponse, () => {
        thirdContinued = true;
    });

    assert.equal(firstContinued, true);
    assert.equal(secondContinued, true);
    assert.equal(thirdContinued, false);
    assert.equal(thirdResponse.statusCode, 429);
    assert.equal(thirdResponse.headers["Retry-After"], "42");
});

test("Redis rate limiter fails open when Redis is unavailable", async () => {
    const limiter = createRedisRateLimiter({
        getClient: async () => {
            throw new Error("Redis unavailable");
        },
        keyPrefix: "studyos:ratelimit:test",
        limit: 1,
        windowSeconds: 60,
        getIdentity: (req) => req.clerkId,
    });
    const response = createResponse();
    let continued = false;

    await limiter({ clerkId: "clerk_user_a" }, response, () => {
        continued = true;
    });

    assert.equal(continued, true);
    assert.equal(response.statusCode, 200);
});
