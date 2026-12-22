DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "Document" d
    LEFT JOIN "User" u ON u."clerkId" = d."ownerClerkId"
    WHERE u."clerkId" IS NULL
  ) THEN
    RAISE EXCEPTION 'Cannot link PDF documents: every ownerClerkId must have a matching User.clerkId';
  END IF;
END
$$;

ALTER TABLE "Document"
ADD CONSTRAINT "Document_ownerClerkId_fkey"
FOREIGN KEY ("ownerClerkId")
REFERENCES "User"("clerkId")
ON DELETE CASCADE
ON UPDATE CASCADE;
