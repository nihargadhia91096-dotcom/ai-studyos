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

function makeAnswerCacheKey({ query, filename, history }) {
    const normalized = JSON.stringify({
        query: query.trim().toLowerCase().replace(/\s+/g, " "),
        filename: filename || "all-documents",
        history: (history || []).slice(-6),
    });
    return `studyos:answer:${createHash("sha256").update(normalized).digest("hex")}`;
}

async function getCachedAnswer(input) {
    const client = await getRedisClient();
    if (!client) return null;
    try {
        const value = await client.get(makeAnswerCacheKey(input));
        return value ? JSON.parse(value) : null;
    } catch (error) {
        console.warn("Redis cache read failed:", error.message);
        return null;
    }
}

async function setCachedAnswer(input, value) {
    const client = await getRedisClient();
    if (!client) return;
    try {
        await client.set(makeAnswerCacheKey(input), JSON.stringify(value), { EX: 900 });
    } catch (error) {
        console.warn("Redis cache write failed:", error.message);
    }
}

export { getCachedAnswer, setCachedAnswer, getRedisClient };
