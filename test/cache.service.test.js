import assert from "node:assert/strict";
import test from "node:test";
import { makeAnswerCacheKey } from "../src/services/cache.service.js";

test("answer cache keys are isolated by user and retrieved context", () => {
    const base = {
        ownerId: "clerk_user_a",
        query: "What is in my notes?",
        filename: null,
        history: [],
        context: "Physics notes",
    };

    assert.notEqual(
        makeAnswerCacheKey(base),
        makeAnswerCacheKey({ ...base, ownerId: "clerk_user_b" }),
    );
    assert.notEqual(
        makeAnswerCacheKey(base),
        makeAnswerCacheKey({ ...base, context: "Chemistry notes" }),
    );
});

test("answer cache keys reject requests without an owner", () => {
    assert.throws(
        () => makeAnswerCacheKey({ query: "question" }),
        /authenticated owner ID/,
    );
});
