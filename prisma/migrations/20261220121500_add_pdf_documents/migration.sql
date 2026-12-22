CREATE TYPE "DocumentStatus" AS ENUM ('QUEUED', 'PROCESSING', 'READY', 'FAILED');

CREATE TABLE "Document" (
    "id" TEXT NOT NULL,
    "ownerClerkId" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "status" "DocumentStatus" NOT NULL DEFAULT 'QUEUED',
    "totalPages" INTEGER,
    "totalChunks" INTEGER,
    "failureMessage" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Document_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Document_storageKey_key" ON "Document"("storageKey");
CREATE INDEX "Document_ownerClerkId_createdAt_idx" ON "Document"("ownerClerkId", "createdAt");
CREATE INDEX "Document_ownerClerkId_status_idx" ON "Document"("ownerClerkId", "status");
