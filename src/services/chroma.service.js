import { Chroma } from "@langchain/community/vectorstores/chroma";
import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";
import { CloudClient } from "chromadb";

// Reuse the vector-store/client instance across requests instead of rebuilding
// the Chroma client and LangChain wrapper for every upload or search.
let vectorStorePromise;

async function createVectorStore() {
    const embeddings = new GoogleGenerativeAIEmbeddings({
        model: "gemini-embedding-001",
        apiKey: process.env.GOOGLE_API_KEY,
    });
    const localAddress =
        process.env.CHROMA_URL || process.env.CHROMA_HOSTPORT;
    const host = process.env.CHROMA_HOST;
    const apiKey = process.env.CHROMA_API_KEY;
    const tenant = process.env.CHROMA_TENANT;
    const database = process.env.CHROMA_DATABASE;

    if (!localAddress && host && apiKey && tenant && database) {
        const cloudHost = host.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
        const client = new CloudClient({
            apiKey,
            host: cloudHost,
            tenant,
            database,
        });

        return new Chroma(embeddings, {
            collectionName: "ai_studyos",
            index: client,
        });
    }

    const chromaAddress = localAddress || "http://localhost:8000";

    const url = /^https?:\/\//i.test(chromaAddress)
        ? chromaAddress
        : `http://${chromaAddress}`;

    return new Chroma(embeddings, {
        collectionName: "ai_studyos",
        url,
    });
}

async function getVectorStore() {
    if (!vectorStorePromise) {
        vectorStorePromise = createVectorStore().catch((error) => {
            // Permit a later request to retry if initial connection setup fails.
            vectorStorePromise = undefined;
            throw error;
        });
    }

    return vectorStorePromise;
}

function requireOwnerId(ownerId) {
    if (typeof ownerId !== "string" || !ownerId.trim()) {
        throw new Error("An authenticated owner ID is required.");
    }

    return ownerId.trim();
}

function createChromaOperations(resolveVectorStore) {
    async function storeChunks(chunks, ownerId, metadata = {}) {
        if (!Array.isArray(chunks) || chunks.length === 0) {
            throw new Error("No chunks provided to store.");
        }

        const normalizedOwnerId = requireOwnerId(ownerId);
        const vectorStore = await resolveVectorStore();
        const documents = chunks.map((chunk) => ({
            pageContent: chunk.text,
            metadata: {
                ...metadata,
                ownerId: normalizedOwnerId,
                page: chunk.page,
                chunkIndex: chunk.chunkIndex,
            },
        }));

        await vectorStore.addDocuments(documents);
        return documents.length;
    }

    async function deleteDocument(ownerId, documentId) {
        if (typeof documentId !== "string" || !documentId.trim()) {
            throw new Error("Document ID is required.");
        }

        const normalizedOwnerId = requireOwnerId(ownerId);
        const vectorStore = await resolveVectorStore();
        await vectorStore.delete({
            filter: {
                $and: [
                    { ownerId: normalizedOwnerId },
                    { filename: documentId.trim() },
                ],
            },
        });
    }

    async function searchChunks(
        query,
        k = 3,
        ownerId,
        filename = null,
        readyDocumentIds = null,
    ) {
        if (typeof query !== "string" || !query.trim()) {
            throw new Error("Search query cannot be empty.");
        }

        const normalizedOwnerId = requireOwnerId(ownerId);
        if (
            readyDocumentIds != null &&
            (!Array.isArray(readyDocumentIds) || readyDocumentIds.length === 0)
        ) {
            return [];
        }

        const vectorStore = await resolveVectorStore();
        const conditions = [{ ownerId: normalizedOwnerId }];
        if (readyDocumentIds) {
            conditions.push({ filename: { $in: readyDocumentIds } });
        }
        if (filename) {
            conditions.push({ filename });
        }
        const filter =
            conditions.length === 1
                ? conditions[0]
                : { $and: conditions };

        return vectorStore.similaritySearch(query.trim(), k, filter);
    }

    return { deleteDocument, searchChunks, storeChunks };
}

const operations = createChromaOperations(getVectorStore);

async function checkChromaAvailability() {
    const vectorStore = await getVectorStore();
    await vectorStore.ensureCollection();
}

const { deleteDocument, searchChunks, storeChunks } = operations;

export {
    checkChromaAvailability,
    createChromaOperations,
    getVectorStore,
    storeChunks,
    searchChunks,
    deleteDocument,
};
