import assert from "node:assert/strict";
import test from "node:test";
import { clerkAuthMiddleware } from "../src/middleware/clerk-auth.middleware.js";

test("auth middleware keeps APIs closed when Clerk is not configured", () => {
    const previousSecret = process.env.CLERK_SECRET_KEY;
    delete process.env.CLERK_SECRET_KEY;
    const middleware = clerkAuthMiddleware();
    const request = {};
    let calledNext = false;

    middleware(request, {}, () => {
        calledNext = true;
    });

    assert.equal(calledNext, true);
    assert.deepEqual(request.auth, { isAuthenticated: false, userId: null });

    if (previousSecret) {
        process.env.CLERK_SECRET_KEY = previousSecret;
    }
});

test("auth middleware fails startup in production without a Clerk secret", () => {
    const previousSecret = process.env.CLERK_SECRET_KEY;
    const previousNodeEnv = process.env.NODE_ENV;
    delete process.env.CLERK_SECRET_KEY;
    process.env.NODE_ENV = "production";

    assert.throws(
        () => clerkAuthMiddleware(),
        /CLERK_SECRET_KEY must be configured/,
    );

    if (previousSecret) {
        process.env.CLERK_SECRET_KEY = previousSecret;
    } else {
        delete process.env.CLERK_SECRET_KEY;
    }
    if (previousNodeEnv) {
        process.env.NODE_ENV = previousNodeEnv;
    } else {
        delete process.env.NODE_ENV;
    }
});

test("auth middleware rejects placeholder Clerk secrets in production", () => {
    const previousSecret = process.env.CLERK_SECRET_KEY;
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.CLERK_SECRET_KEY = "replace-me";
    process.env.NODE_ENV = "production";

    assert.throws(
        () => clerkAuthMiddleware(),
        /contains a placeholder value/,
    );

    if (previousSecret) {
        process.env.CLERK_SECRET_KEY = previousSecret;
    } else {
        delete process.env.CLERK_SECRET_KEY;
    }
    if (previousNodeEnv) {
        process.env.NODE_ENV = previousNodeEnv;
    } else {
        delete process.env.NODE_ENV;
    }
});
