import {
    CreateBucketCommand,
    DeleteObjectCommand,
    GetObjectCommand,
    HeadBucketCommand,
    PutObjectCommand,
    S3Client,
} from "@aws-sdk/client-s3";

let client;

function getBucketName() {
    const bucket = process.env.OBJECT_STORAGE_BUCKET;
    if (!bucket) {
        throw new Error("OBJECT_STORAGE_BUCKET must be configured.");
    }

    return bucket;
}

function getS3Client() {
    if (client) {
        return client;
    }

    const accessKeyId = process.env.OBJECT_STORAGE_ACCESS_KEY;
    const secretAccessKey = process.env.OBJECT_STORAGE_SECRET_KEY;
    if (Boolean(accessKeyId) !== Boolean(secretAccessKey)) {
        throw new Error(
            "OBJECT_STORAGE_ACCESS_KEY and OBJECT_STORAGE_SECRET_KEY must be configured together.",
        );
    }

    const endpoint = process.env.OBJECT_STORAGE_ENDPOINT;
    client = new S3Client({
        region: process.env.OBJECT_STORAGE_REGION || "us-east-1",
        ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
        ...(accessKeyId
            ? {
                  credentials: {
                      accessKeyId,
                      secretAccessKey,
                  },
              }
            : {}),
    });

    return client;
}

async function ensureObjectStorageBucket() {
    const s3 = getS3Client();
    const bucket = getBucketName();
    try {
        await s3.send(new HeadBucketCommand({ Bucket: bucket }));
    } catch (error) {
        const statusCode = error.$metadata?.httpStatusCode;
        if (
            statusCode !== 404 &&
            error.name !== "NotFound" &&
            error.name !== "NoSuchBucket"
        ) {
            throw error;
        }
        await s3.send(new CreateBucketCommand({ Bucket: bucket }));
    }
}

async function putObject({ key, body, contentLength, contentType }) {
    await getS3Client().send(
        new PutObjectCommand({
            Bucket: getBucketName(),
            Key: key,
            Body: body,
            ContentLength: contentLength,
            ContentType: contentType,
        }),
    );
}

async function getObjectBuffer(key) {
    const result = await getS3Client().send(
        new GetObjectCommand({
            Bucket: getBucketName(),
            Key: key,
        }),
    );
    if (!result.Body) {
        throw new Error("Object storage returned an empty PDF object.");
    }

    return Buffer.from(await result.Body.transformToByteArray());
}

async function deleteObject(key) {
    await getS3Client().send(
        new DeleteObjectCommand({
            Bucket: getBucketName(),
            Key: key,
        }),
    );
}

async function checkObjectStorageAvailability() {
    await getS3Client().send(
        new HeadBucketCommand({ Bucket: getBucketName() }),
    );
}

async function closeObjectStorage() {
    client?.destroy();
    client = undefined;
}

export {
    checkObjectStorageAvailability,
    closeObjectStorage,
    deleteObject,
    ensureObjectStorageBucket,
    getObjectBuffer,
    putObject,
};
