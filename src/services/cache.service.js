import { createHash } from "node:crypto";

let clientPromise;
async function getRedisClient() {
    if (!process.env.REDIS_URL) return null;
    if (!clientPromise) {
        clientPromise = import("redis").then(async ({ createClient }) => {
            const client = createClient({ url: process.env.REDIS_URL });
            client.on("error", (error) => console.error("Redis error:", error.message));
            await client.connect();
            return client;
        }).catch((error) => {
            clientPromise = undefined;
            console.warn("Redis cache disabled:", error.message);
            return null;
        });
    }
    return clientPromise;
}

function makeAnswerCacheKey({ ownerId, query, filename, history, context }) {
    if (typeof ownerId !== "string" || !ownerId.trim()) {
        throw new Error("An authenticated owner ID is required for answer caching.");
    }
    if (typeof query !== "string" || !query.trim()) {
        throw new Error("A non-empty query is required for answer caching.");
    }
    if (history != null && !Array.isArray(history)) {
        throw new Error("Answer cache history must be an array.");
    }
    const normalized = JSON.stringify({
        ownerId: ownerId.trim(),
        query: query.trim().toLowerCase().replace(/\s+/g, " "),
        filename: filename || null,
        history: (history || []).slice(-6),
        context: context || "",
    });
    return `studyos:answer:${createHash("sha256").update(normalized).digest("hex")}`;
}

async function getCachedAnswer(input) {
    const key = makeAnswerCacheKey(input);
    const client = await getRedisClient();
    if (!client) return null;
    try {
        const value = await client.get(key);
        return value ? JSON.parse(value) : null;
    } catch (error) {
        console.warn("Redis cache read failed:", error.message);
        return null;
    }
}

async function setCachedAnswer(input, value) {
    const key = makeAnswerCacheKey(input);
    const client = await getRedisClient();
    if (!client) return;
    try {
        await client.set(key, JSON.stringify(value), { EX: 900 });
    } catch (error) {
        console.warn("Redis cache write failed:", error.message);
    }
}

export { getCachedAnswer, makeAnswerCacheKey, setCachedAnswer, getRedisClient };
