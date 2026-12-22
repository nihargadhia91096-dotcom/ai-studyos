function normalizeOrigin(origin) {
    if (typeof origin !== "string" || !origin.trim()) {
        return null;
    }

    const normalized = origin.trim();
    try {
        const url = new URL(normalized);
        if (
            !["http:", "https:"].includes(url.protocol) ||
            url.username ||
            url.password ||
            url.pathname !== "/" ||
            url.search ||
            url.hash
        ) {
            return null;
        }
        return url.origin;
    } catch {
        return null;
    }
}

function getAllowedOrigins({
    frontendOrigin = process.env.FRONTEND_ORIGIN,
    frontendOrigins = process.env.FRONTEND_ORIGINS,
    nodeEnv = process.env.NODE_ENV,
} = {}) {
    const entries = [frontendOrigin, frontendOrigins]
        .filter(Boolean)
        .flatMap((value) => value.split(","));
    const normalized = entries
        .map(normalizeOrigin)
        .filter(Boolean);

    if (nodeEnv === "production" && normalized.length === 0) {
        throw new Error(
            "FRONTEND_ORIGIN or FRONTEND_ORIGINS must configure at least one allowed frontend origin in production.",
        );
    }

    if (normalized.length === 0) {
        normalized.push("http://localhost:5173", "http://localhost:8080");
    }

    if (nodeEnv !== "production") {
        normalized.push("http://localhost:5173", "http://localhost:8080");
    }

    return [...new Set(normalized)];
}

function createCorsOriginValidator(allowedOrigins) {
    const originSet = new Set(allowedOrigins);
    return (origin, callback) => {
        if (!origin || originSet.has(normalizeOrigin(origin))) {
            return callback(null, true);
        }
        return callback(new Error(`CORS blocked origin: ${origin}`));
    };
}

export {
    createCorsOriginValidator,
    getAllowedOrigins,
    normalizeOrigin,
};
