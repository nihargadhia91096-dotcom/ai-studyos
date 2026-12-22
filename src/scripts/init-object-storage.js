import "dotenv/config";
import { setTimeout as delay } from "node:timers/promises";
import { ensureObjectStorageBucket } from "../services/object-storage.service.js";

let lastError;
for (let attempt = 1; attempt <= 30; attempt += 1) {
    try {
        await ensureObjectStorageBucket();
        console.info("Object storage bucket is ready.");
        process.exit(0);
    } catch (error) {
        lastError = error;
        if (attempt < 30) {
            await delay(2_000);
        }
    }
}

console.error("Could not initialize object storage:", lastError);
process.exit(1);
