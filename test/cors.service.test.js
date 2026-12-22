import assert from "node:assert/strict";
import test from "node:test";
import {
    createCorsOriginValidator,
    getAllowedOrigins,
    normalizeOrigin,
} from "../src/services/cors.service.js";

test("CORS origin parsing accepts exact HTTPS origins and rejects paths", () => {
    assert.equal(
        normalizeOrigin("https://study.example.com"),
        "https://study.example.com",
    );
    assert.equal(
        normalizeOrigin("https://study.example.com/app"),
        null,
    );
});

test("CORS configuration supports a comma-separated frontend origin list", () => {
    assert.deepEqual(
        getAllowedOrigins({
            frontendOrigin: "https://study.example.com/",
            frontendOrigins:
                "https://preview.example.com, https://admin.example.com",
            nodeEnv: "production",
        }),
        [
            "https://study.example.com",
            "https://preview.example.com",
            "https://admin.example.com",
        ],
    );
});

test("CORS validator rejects an origin outside the allowlist", () => {
    const validator = createCorsOriginValidator([
        "https://study.example.com",
    ]);

    validator("https://evil.example.com", (error, allowed) => {
        assert.match(error.message, /CORS blocked origin/);
        assert.equal(allowed, undefined);
    });

    validator("https://study.example.com", (error, allowed) => {
        assert.equal(error, null);
        assert.equal(allowed, true);
    });
});
