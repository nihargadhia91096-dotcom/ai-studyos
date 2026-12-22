import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.ts";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
    throw new Error("DATABASE_URL must be set before initializing Prisma.");
}

const poolMax = Number(process.env.DB_POOL_MAX ?? 5);
if (!Number.isInteger(poolMax) || poolMax < 1) {
    throw new Error("DB_POOL_MAX must be a positive integer.");
}

const adapter = new PrismaPg({
    connectionString,
    max: poolMax,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
});
const prisma = new PrismaClient({ adapter });

export default prisma;
