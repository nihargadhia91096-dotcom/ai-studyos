import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import {
    createRequestLoggingMiddleware,
    createStructuredLogger,
} from "../src/services/logging.service.js";

test("structured logger writes JSON with level, event, and fields", () => {
    const records = [];
    const stream = {
        write(value) {
            records.push(JSON.parse(value));
        },
    };
    const logger = createStructuredLogger({
        stdout: stream,
        stderr: stream,
    });

    logger.warn("pdf.processing", {
        requestId: "request_1",
        documentId: "document_1",
    });

    assert.equal(records[0].level, "warn");
    assert.equal(records[0].event, "pdf.processing");
    assert.equal(records[0].requestId, "request_1");
    assert.equal(records[0].documentId, "document_1");
    assert.equal(typeof records[0].timestamp, "string");
});

test("request logging middleware preserves and returns a request ID", () => {
    const entries = [];
    const logger = {
        info(event, fields) {
            entries.push(["info", event, fields]);
        },
        warn(event, fields) {
            entries.push(["warn", event, fields]);
        },
        error(event, fields) {
            entries.push(["error", event, fields]);
        },
    };
    const middleware = createRequestLoggingMiddleware({
        logger,
        generateRequestId: () => "generated_request",
    });
    const request = {
        method: "GET",
        url: "/api/health",
        originalUrl: "/api/health?probe=true",
        get(header) {
            return header === "x-request-id" ? "incoming_request" : null;
        },
    };
    const response = new EventEmitter();
    response.statusCode = 200;
    response.headers = {};
    response.setHeader = (name, value) => {
        response.headers[name] = value;
    };
    let continued = false;

    middleware(request, response, () => {
        continued = true;
    });
    response.emit("finish");

    assert.equal(continued, true);
    assert.equal(request.requestId, "incoming_request");
    assert.equal(response.headers["x-request-id"], "incoming_request");
    assert.equal(entries[0][0], "info");
    assert.equal(entries[0][1], "http.request");
    assert.equal(entries[0][2].requestId, "incoming_request");
    assert.equal(entries[0][2].path, "/api/health");
    assert.equal(typeof entries[0][2].durationMs, "number");
});

test("request logging middleware replaces unsafe incoming request IDs", () => {
    const entries = [];
    const logger = {
        info(event, fields) {
            entries.push([event, fields]);
        },
        warn() {},
        error() {},
    };
    const middleware = createRequestLoggingMiddleware({
        logger,
        generateRequestId: () => "safe_generated_request",
    });
    const request = {
        method: "GET",
        url: "/api/health",
        get(header) {
            return header === "x-request-id"
                ? "unsafe\nrequest\rid"
                : null;
        },
    };
    const response = new EventEmitter();
    response.statusCode = 200;
    response.setHeader = () => {};

    middleware(request, response, () => {});
    response.emit("finish");

    assert.equal(request.requestId, "safe_generated_request");
});
