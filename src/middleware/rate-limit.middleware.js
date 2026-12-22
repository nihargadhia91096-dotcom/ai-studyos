function requireText(value, field) {
    if (typeof value !== "string" || !value.trim()) {
        throw new Error(`${field} must be a non-empty string.`);
    }

    return value.trim();
}

function createRedisRateLimiter({
    getClient,
    keyPrefix,
    limit,
    windowSeconds,
    getIdentity = (req) => req.clerkId,
}) {
    if (!Number.isInteger(limit) || limit < 1) {
        throw new Error("Rate limit must be a positive integer.");
    }
    if (!Number.isInteger(windowSeconds) || windowSeconds < 1) {
        throw new Error("Rate limit window must be a positive integer.");
    }

    return async function rateLimit(req, res, next) {
        let identity;
        try {
            identity = requireText(getIdentity(req), "Rate limit identity");
        } catch (error) {
            if (typeof next === "function") {
                return next();
            }
            throw error;
        }

        const key = `${keyPrefix}:${identity}`;
        try {
            const client = await getClient();
            if (!client) {
                return next();
            }

            const count = await client.eval(
                [
                    "local count = redis.call('INCR', KEYS[1])",
                    "if count == 1 then",
                    "redis.call('EXPIRE', KEYS[1], ARGV[1])",
                    "end",
                    "return count",
                ].join("\n"),
                {
                    keys: [key],
                    arguments: [String(windowSeconds)],
                },
            );

            const remaining = Math.max(limit - Number(count), 0);
            res.setHeader("X-RateLimit-Limit", String(limit));
            res.setHeader("X-RateLimit-Remaining", String(remaining));

            if (Number(count) > limit) {
                const ttl = await client.ttl(key);
                const retryAfter = ttl > 0 ? ttl : windowSeconds;
                res.setHeader("Retry-After", String(retryAfter));
                return res.status(429).json({
                    success: false,
                    message: "Too many requests. Please try again later.",
                });
            }
        } catch (error) {
            console.warn("Redis rate limiting unavailable; request allowed:", {
                error: error.message,
                keyPrefix,
            });
        }

        return next();
    };
}

export { createRedisRateLimiter };
