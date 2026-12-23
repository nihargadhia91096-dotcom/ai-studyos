import assert from "node:assert/strict";
import test from "node:test";
import { createChromaOperations } from "../src/services/chroma.service.js";

test("Chroma writes owner metadata and scopes searches and deletes", async () => {
    const calls = { added: [], deleted: [], searches: [] };
    const collection = {
        add: async (records) => calls.added.push(records),
        delete: async (options) => calls.deleted.push(options),
        query: async (options) => {
            calls.searches.push(options);
            return {
                documents: [["private notes"]],
                metadatas: [[{ ownerId: "clerk_user_a" }]],
            };
        },
    };
    const embeddings = {
        embedDocuments: async (documents) => documents.map(() => [0.1, 0.2]),
        embedQuery: async () => [0.1, 0.2],
    };
    const operations = createChromaOperations(
        async () => collection,
        () => embeddings,
    );

    const stored = await operations.storeChunks(
        [
            { text: "private notes", page: 1, chunkIndex: 0 },
            { text: "more notes", page: 2, chunkIndex: 1 },
        ],
        "clerk_user_a",
        { source: "notes.pdf", filename: "document-id" },
    );
    const searchResults = await operations.searchChunks(
        "question",
        3,
        "clerk_user_a",
        "document-id",
        ["document-id"],
    );
    await operations.deleteDocument("clerk_user_a", "document-id");

    assert.equal(stored, 2);
    assert.equal(calls.added[0].documents[0], "private notes");
    assert.equal(calls.added[0].metadatas[0].ownerId, "clerk_user_a");
    assert.equal(calls.added[0].metadatas[0].filename, "document-id");
    assert.equal(calls.added[0].embeddings.length, 2);
    assert.deepEqual(calls.searches[0].where, {
        $and: [
            { ownerId: "clerk_user_a" },
            { filename: { $in: ["document-id"] } },
            { filename: "document-id" },
        ],
    });
    assert.equal(calls.searches[0].nResults, 3);
    assert.deepEqual(searchResults, [
        {
            pageContent: "private notes",
            metadata: { ownerId: "clerk_user_a" },
        },
    ]);
    assert.deepEqual(calls.deleted[0].where, {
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

test("Chroma does not store records when embedding counts do not match", async () => {
    let addCalled = false;
    const collection = {
        async add() {
            addCalled = true;
        },
    };
    const operations = createChromaOperations(
        async () => collection,
        () => ({
            async embedDocuments() {
                return [];
            },
        }),
    );

    await assert.rejects(
        operations.storeChunks(
            [{ text: "private notes", page: 1, chunkIndex: 0 }],
            "clerk_user_a",
        ),
        /unexpected vector count/,
    );
    assert.equal(addCalled, false);
});
