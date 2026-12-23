import crypto from "node:crypto";

function writeStructuredLog(stream, level, event, fields = {}) {
    const entry = {
        level,
        event,
        timestamp: new Date().toISOString(),
        ...fields,
    };

    stream.write(`${JSON.stringify(entry)}\n`);
}

function createStructuredLogger({
    stdout = process.stdout,
    stderr = process.stderr,
} = {}) {
    return {
        info(event, fields = {}) {
            writeStructuredLog(stdout, "info", event, fields);
        },
        warn(event, fields = {}) {
            writeStructuredLog(stderr, "warn", event, fields);
        },
        error(event, fields = {}) {
            writeStructuredLog(stderr, "error", event, fields);
        },
    };
}

function createRequestLoggingMiddleware({
    logger = createStructuredLogger(),
    generateRequestId = () => crypto.randomUUID(),
} = {}) {
    return (req, res, next) => {
        const incomingRequestId =
            typeof req.get === "function" ? req.get("x-request-id") : null;
        const requestId =
            typeof incomingRequestId === "string" &&
            /^[A-Za-z0-9._:-]{1,128}$/.test(incomingRequestId)
                ? incomingRequestId
                : generateRequestId();

        req.requestId = requestId;
        res.setHeader("x-request-id", requestId);

        const startedAt = process.hrtime.bigint();
        res.on("finish", () => {
            const durationMs = Number(
                process.hrtime.bigint() - startedAt,
            ) / 1_000_000;
            const fields = {
                requestId,
                method: req.method,
                path: req.originalUrl?.split("?")[0] || req.url,
                statusCode: res.statusCode,
                durationMs: Number(durationMs.toFixed(2)),
            };

            if (res.statusCode >= 500) {
                logger.error("http.request", fields);
            } else if (res.statusCode >= 400) {
                logger.warn("http.request", fields);
            } else {
                logger.info("http.request", fields);
            }
        });

        next();
    };
}

const logger = createStructuredLogger();

export {
    createRequestLoggingMiddleware,
    createStructuredLogger,
    logger,
};
