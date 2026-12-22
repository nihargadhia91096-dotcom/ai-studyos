const DOCUMENT_STATUSES = new Set([
    "QUEUED",
    "PROCESSING",
    "READY",
    "FAILED",
    "DELETING",
]);

function requireText(value, field) {
    if (typeof value !== "string" || !value.trim()) {
        throw new Error(`${field} must be a non-empty string.`);
    }

    return value.trim();
}

function createPdfDocumentService(prisma) {
    if (!prisma?.document) {
        throw new Error("A Prisma document model is required.");
    }

    async function createDocument({
        id,
        ownerClerkId,
        originalName,
        storageKey,
    }) {
        return prisma.document.create({
            data: {
                id: requireText(id, "id"),
                ownerClerkId: requireText(ownerClerkId, "ownerClerkId"),
                originalName: requireText(originalName, "originalName"),
                storageKey: requireText(storageKey, "storageKey"),
            },
        });
    }

    async function listDocuments(ownerClerkId, { page = 1, limit = 20 } = {}) {
        const normalizedOwnerClerkId = requireText(
            ownerClerkId,
            "ownerClerkId",
        );
        if (!Number.isInteger(page) || page < 1) {
            throw new Error("page must be a positive integer.");
        }
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
            throw new Error("limit must be an integer between 1 and 100.");
        }

        const where = { ownerClerkId: normalizedOwnerClerkId };
        const [documents, total] = await Promise.all([
            prisma.document.findMany({
                where,
                orderBy: { createdAt: "desc" },
                skip: (page - 1) * limit,
                take: limit,
                select: {
                    id: true,
                    originalName: true,
                    status: true,
                    totalPages: true,
                    totalChunks: true,
                    failureMessage: true,
                    createdAt: true,
                    updatedAt: true,
                },
            }),
            prisma.document.count({ where }),
        ]);

        return {
            documents,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit),
            },
        };
    }

    async function listReadyDocumentIds(ownerClerkId) {
        const documents = await prisma.document.findMany({
            where: {
                ownerClerkId: requireText(ownerClerkId, "ownerClerkId"),
                status: "READY",
            },
            select: { id: true },
        });

        return documents.map(({ id }) => id);
    }

    async function getOwnedDocument(ownerClerkId, id) {
        return prisma.document.findFirst({
            where: {
                id: requireText(id, "id"),
                ownerClerkId: requireText(ownerClerkId, "ownerClerkId"),
            },
        });
    }

    async function getDocumentById(id) {
        return prisma.document.findUnique({
            where: { id: requireText(id, "id") },
        });
    }

    async function updateDocumentStatus({
        id,
        status,
        totalPages = null,
        totalChunks = null,
        failureMessage = null,
    }) {
        if (!DOCUMENT_STATUSES.has(status)) {
            throw new Error("Invalid PDF document status.");
        }

        return prisma.document.update({
            where: { id: requireText(id, "id") },
            data: {
                status,
                totalPages,
                totalChunks,
                failureMessage,
            },
        });
    }

    async function deleteOwnedDocument(ownerClerkId, id) {
        const result = await prisma.document.deleteMany({
            where: {
                id: requireText(id, "id"),
                ownerClerkId: requireText(ownerClerkId, "ownerClerkId"),
            },
        });

        return result.count === 1;
    }

    async function markOwnedDocumentDeleting(ownerClerkId, id) {
        const result = await prisma.document.updateMany({
            where: {
                id: requireText(id, "id"),
                ownerClerkId: requireText(ownerClerkId, "ownerClerkId"),
                status: { not: "DELETING" },
            },
            data: {
                status: "DELETING",
                failureMessage: null,
            },
        });

        if (result.count === 1) {
            return true;
        }

        return Boolean(await getOwnedDocument(ownerClerkId, id));
    }

    return {
        createDocument,
        deleteOwnedDocument,
        getDocumentById,
        getOwnedDocument,
        listDocuments,
        listReadyDocumentIds,
        markOwnedDocumentDeleting,
        updateDocumentStatus,
    };
}

export { createPdfDocumentService };
