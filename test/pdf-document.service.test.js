import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createPdfDocumentService } from "../src/services/pdf-document.service.js";

test("PDF document reads and deletes are scoped to the Clerk owner", async () => {
    const calls = [];
    const prisma = {
        document: {
            findMany: async (args) => {
                calls.push(["findMany", args]);
                return [];
            },
            findFirst: async (args) => {
                calls.push(["findFirst", args]);
                return null;
            },
            count: async (args) => {
                calls.push(["count", args]);
                return 0;
            },
            deleteMany: async (args) => {
                calls.push(["deleteMany", args]);
                return { count: 1 };
            },
        },
    };
    const documents = createPdfDocumentService(prisma);

    await documents.listDocuments("clerk_user_a");
    await documents.listReadyDocumentIds("clerk_user_a");
    await documents.getOwnedDocument("clerk_user_a", "document_a");
    await documents.deleteOwnedDocument("clerk_user_a", "document_a");

    assert.deepEqual(calls, [
        ["findMany", { where: { ownerClerkId: "clerk_user_a" }, orderBy: { createdAt: "desc" }, skip: 0, take: 20, select: {
            id: true,
            originalName: true,
            status: true,
            totalPages: true,
            totalChunks: true,
            failureMessage: true,
            createdAt: true,
            updatedAt: true,
        } }],
        [
            "count",
            { where: { ownerClerkId: "clerk_user_a" } },
        ],
        [
            "findMany",
            {
                where: {
                    ownerClerkId: "clerk_user_a",
                    status: "READY",
                },
                select: { id: true },
            },
        ],
        [
            "findFirst",
            {
                where: {
                    id: "document_a",
                    ownerClerkId: "clerk_user_a",
                },
            },
        ],
        [
            "deleteMany",
            {
                where: {
                    id: "document_a",
                    ownerClerkId: "clerk_user_a",
                },
            },
        ],
    ]);
});

test("PDF document pagination returns owner-scoped metadata", async () => {
    const calls = [];
    const prisma = {
        document: {
            findMany: async (args) => {
                calls.push(["findMany", args]);
                return [];
            },
            count: async (args) => {
                calls.push(["count", args]);
                return 6;
            },
        },
    };
    const documents = createPdfDocumentService(prisma);

    const result = await documents.listDocuments("clerk_user_a", {
        page: 2,
        limit: 5,
    });

    assert.deepEqual(calls[0][1].where, {
        ownerClerkId: "clerk_user_a",
    });
    assert.equal(calls[0][1].skip, 5);
    assert.equal(calls[0][1].take, 5);
    assert.deepEqual(result.pagination, {
        page: 2,
        limit: 5,
        total: 6,
        totalPages: 2,
    });
});

test("PDF document Prisma migration safely enforces user ownership", async () => {
    const [schema, migration] = await Promise.all([
        readFile(
            new URL("../prisma/schema.prisma", import.meta.url),
            "utf8",
        ),
        readFile(
            new URL(
                "../prisma/migrations/20261222110000_link_documents_to_users/migration.sql",
                import.meta.url,
            ),
            "utf8",
        ),
    ]);

    assert.match(schema, /documents\s+Document\[\]/);
    assert.match(
        schema,
        /owner\s+User\s+@relation\(fields: \[ownerClerkId\], references: \[clerkId\], onDelete: Cascade\)/,
    );
    assert.match(
        migration,
        /matching User\.clerkId/,
    );
    assert.match(
        migration,
        /REFERENCES "User"\("clerkId"\)[\s\S]*ON DELETE CASCADE/,
    );
});

test("PDF document deletion is marked before cleanup and can be retried", async () => {
    const calls = [];
    const prisma = {
        document: {
            updateMany: async (args) => {
                calls.push(["updateMany", args]);
                return { count: 1 };
            },
            findFirst: async (args) => {
                calls.push(["findFirst", args]);
                return null;
            },
        },
    };
    const documents = createPdfDocumentService(prisma);

    assert.equal(
        await documents.markOwnedDocumentDeleting(
            "clerk_user_a",
            "document_a",
        ),
        true,
    );
    assert.deepEqual(calls[0], [
        "updateMany",
        {
            where: {
                id: "document_a",
                ownerClerkId: "clerk_user_a",
                status: { not: "DELETING" },
            },
            data: {
                status: "DELETING",
                failureMessage: null,
            },
        },
    ]);
});
