import assert from "node:assert/strict";
import test from "node:test";
import { createChromaOperations } from "../src/services/chroma.service.js";

test("Chroma writes owner metadata and scopes searches and deletes", async () => {
    const calls = { added: [], deleted: [], searches: [] };
    const vectorStore = {
        addDocuments: async (documents) => calls.added.push(documents),
        delete: async (options) => calls.deleted.push(options),
        similaritySearch: async (...args) => {
            calls.searches.push(args);
            return [];
        },
    };
    const operations = createChromaOperations(async () => vectorStore);

    await operations.storeChunks(
        [{ text: "private notes", page: 1, chunkIndex: 0 }],
        "clerk_user_a",
        { source: "notes.pdf", filename: "document-id" },
    );
    await operations.searchChunks(
        "question",
        3,
        "clerk_user_a",
        "document-id",
        ["document-id"],
    );
    await operations.deleteDocument("clerk_user_a", "document-id");

    assert.equal(calls.added[0][0].metadata.ownerId, "clerk_user_a");
    assert.deepEqual(calls.searches[0][2], {
        $and: [
            { ownerId: "clerk_user_a" },
            { filename: { $in: ["document-id"] } },
            { filename: "document-id" },
        ],
    });
    assert.deepEqual(calls.deleted[0].filter, {
        $and: [
            { ownerId: "clerk_user_a" },
            { filename: "document-id" },
        ],
    });
});

test("Chroma operations reject missing owner identity", async () => {
    const operations = createChromaOperations(async () => {
        throw new Error("Vector store should not be resolved.");
    });

    await assert.rejects(
        operations.searchChunks("question", 3, ""),
        /authenticated owner ID/,
    );
});
