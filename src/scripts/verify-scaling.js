import { fileURLToPath } from "node:url";

function readPositiveInteger(value, field) {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`${field} must be a positive integer.`);
    }
    return parsed;
}

function verifyScalingConfig({
    apiReplicas = Number(process.env.API_REPLICAS ?? 2),
    workerReplicas = Number(process.env.WORKER_REPLICAS ?? 1),
    apiPoolMax = Number(process.env.DB_POOL_MAX ?? 5),
    workerPoolMax = Number(process.env.WORKER_DB_POOL_MAX ?? 2),
    postgresMaxConnections = Number(
        process.env.POSTGRES_MAX_CONNECTIONS ?? 100,
    ),
} = {}) {
    apiReplicas = readPositiveInteger(apiReplicas, "API_REPLICAS");
    workerReplicas = readPositiveInteger(workerReplicas, "WORKER_REPLICAS");
    apiPoolMax = readPositiveInteger(apiPoolMax, "DB_POOL_MAX");
    workerPoolMax = readPositiveInteger(
        workerPoolMax,
        "WORKER_DB_POOL_MAX",
    );
    postgresMaxConnections = readPositiveInteger(
        postgresMaxConnections,
        "POSTGRES_MAX_CONNECTIONS",
    );

    const apiConnections = apiReplicas * apiPoolMax;
    const workerConnections = workerReplicas * workerPoolMax;
    const applicationConnections = apiConnections + workerConnections;
    const reserveConnections = 10;
    const availableConnections =
        postgresMaxConnections - reserveConnections;
    const safe =
        applicationConnections <= availableConnections;

    return {
        apiReplicas,
        workerReplicas,
        apiPoolMax,
        workerPoolMax,
        postgresMaxConnections,
        reserveConnections,
        apiConnections,
        workerConnections,
        applicationConnections,
        availableConnections,
        safe,
    };
}

function formatScalingReport(result) {
    return [
        `API replicas: ${result.apiReplicas} x ${result.apiPoolMax} pool = ${result.apiConnections} connections`,
        `Worker replicas: ${result.workerReplicas} x ${result.workerPoolMax} pool = ${result.workerConnections} connections`,
        `Application connections: ${result.applicationConnections}`,
        `Reserved connections: ${result.reserveConnections}`,
        `Available PostgreSQL connections: ${result.availableConnections}`,
        `Status: ${result.safe ? "SAFE" : "UNSAFE"}`,
    ].join("\n");
}

const isMainModule =
    process.argv[1] &&
    fileURLToPath(import.meta.url) === process.argv[1];

if (isMainModule) {
    try {
        const result = verifyScalingConfig();
        console.log(formatScalingReport(result));
        if (!result.safe) {
            process.exitCode = 1;
        }
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}

export { formatScalingReport, readPositiveInteger, verifyScalingConfig };
