import "dotenv/config";
import { randomUUID } from "node:crypto";
import {
    deleteDocument,
    searchChunks,
    storeChunks,
} from "./src/services/chroma.service.js";

async function testChroma() {
    const ownerId = "local-chroma-test";
    const documentId = randomUUID();

    try {
        console.log("Testing ChromaDB integration...");

        const chunks = [
            {
                text: "AI StudyOS helps students understand their study materials.",
                page: 1,
                chunkIndex: 0,
            },
            {
                text: "Retrieval-Augmented Generation retrieves relevant information from documents.",
                page: 1,
                chunkIndex: 1,
            },
        ];

        const count = await storeChunks(chunks, ownerId, {
            source: "test-document",
            filename: documentId,
        });

        console.log(`Successfully stored ${count} chunks!`);

        const results = await searchChunks(
            "What does AI StudyOS do?",
            2,
            ownerId,
            documentId,
            [documentId],
        );

        console.log("\nSearch results:");

        results.forEach((doc, index) => {
            console.log(`${index + 1}. ${doc.pageContent}`);
        });

        console.log("\nChromaDB integration test passed!");
    } catch (error) {
        console.error("ChromaDB test failed:", error.message);
        process.exitCode = 1;
    } finally {
        try {
            await deleteDocument(ownerId, documentId);
        } catch (error) {
            console.error("ChromaDB smoke-test cleanup failed:", error.message);
            process.exitCode = 1;
        }
    }
}

testChroma();
