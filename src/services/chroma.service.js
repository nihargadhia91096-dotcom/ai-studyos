import { randomUUID } from "node:crypto";
import { ChromaClient, CloudClient } from "chromadb";
import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";

const COLLECTION_NAME = "ai_studyos";
let collectionPromise;
let embeddingModel;

function createChromaClient() {
    const localAddress =
        process.env.CHROMA_URL || process.env.CHROMA_HOSTPORT;
    const host = process.env.CHROMA_HOST;
    const apiKey = process.env.CHROMA_API_KEY;
    const tenant = process.env.CHROMA_TENANT;
    const database = process.env.CHROMA_DATABASE;

    if (!localAddress && host && apiKey && tenant && database) {
        const cloudAddress = new URL(
            /^https?:\/\//i.test(host) ? host : `https://${host}`,
        );
        return new CloudClient({
            apiKey,
            host: cloudAddress.hostname,
            port: Number(cloudAddress.port) || 443,
            tenant,
            database,
        });
    }

    const address = localAddress || "http://localhost:8000";
    const url = new URL(
        /^https?:\/\//i.test(address) ? address : `http://${address}`,
    );

    return new ChromaClient({
        host: url.hostname,
        port: Number(url.port) || (url.protocol === "https:" ? 443 : 8000),
        ssl: url.protocol === "https:",
    });
}

async function createCollection() {
    const client = createChromaClient();
    return client.getOrCreateCollection({
        name: COLLECTION_NAME,
        embeddingFunction: null,
    });
}

async function getCollection() {
    if (!collectionPromise) {
        collectionPromise = createCollection().catch((error) => {
            collectionPromise = undefined;
            throw error;
        });
    }

    return collectionPromise;
}

function getEmbeddingModel() {
    if (!embeddingModel) {
        embeddingModel = new GoogleGenerativeAIEmbeddings({
            model: "gemini-embedding-001",
            apiKey: process.env.GOOGLE_API_KEY,
        });
    }

    return embeddingModel;
}

function requireOwnerId(ownerId) {
    if (typeof ownerId !== "string" || !ownerId.trim()) {
        throw new Error("An authenticated owner ID is required.");
    }

    return ownerId.trim();
}

function createChromaOperations(
    resolveCollection,
    resolveEmbeddings = getEmbeddingModel,
) {
    async function storeChunks(chunks, ownerId, metadata = {}) {
        if (!Array.isArray(chunks) || chunks.length === 0) {
            throw new Error("No chunks provided to store.");
        }

        const normalizedOwnerId = requireOwnerId(ownerId);
        const embeddings = await resolveEmbeddings();
        const collection = await resolveCollection();
        const documents = chunks.map((chunk) => chunk.text);
        const vectors = await embeddings.embedDocuments(documents);
        if (vectors.length !== documents.length) {
            throw new Error(
                "Embedding provider returned an unexpected vector count.",
            );
        }

        const metadatas = chunks.map((chunk) => ({
            ...metadata,
            ownerId: normalizedOwnerId,
            page: chunk.page,
            chunkIndex: chunk.chunkIndex,
        }));

        await collection.add({
            ids: chunks.map(() => randomUUID()),
            embeddings: vectors,
            documents,
            metadatas,
        });
        return documents.length;
    }

    async function deleteDocument(ownerId, documentId) {
        if (typeof documentId !== "string" || !documentId.trim()) {
            throw new Error("Document ID is required.");
        }

        const normalizedOwnerId = requireOwnerId(ownerId);
        const collection = await resolveCollection();
        await collection.delete({
            where: {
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

        const conditions = [{ ownerId: normalizedOwnerId }];
        if (readyDocumentIds) {
            conditions.push({ filename: { $in: readyDocumentIds } });
        }
        if (filename) {
            conditions.push({ filename });
        }
        const where =
            conditions.length === 1
                ? conditions[0]
                : { $and: conditions };
        const embeddings = await resolveEmbeddings();
        const queryEmbedding = await embeddings.embedQuery(query.trim());
        const collection = await resolveCollection();
        const results = await collection.query({
            queryEmbeddings: [queryEmbedding],
            nResults: k,
            where,
            include: ["documents", "metadatas"],
        });

        const documents = results.documents[0] || [];
        const metadatas = results.metadatas[0] || [];
        return documents.flatMap((pageContent, index) =>
            pageContent == null
                ? []
                : [
                    {
                        pageContent,
                        metadata: metadatas[index] || {},
                    },
                ],
        );
    }

    return { deleteDocument, searchChunks, storeChunks };
}

const operations = createChromaOperations(getCollection);

async function checkChromaAvailability() {
    const collection = await getCollection();
    await collection.count();
}

const { deleteDocument, searchChunks, storeChunks } = operations;

export {
    checkChromaAvailability,
    createChromaOperations,
    deleteDocument,
    searchChunks,
    storeChunks,
};
