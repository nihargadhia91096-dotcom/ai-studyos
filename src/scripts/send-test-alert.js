import "dotenv/config";
import { fileURLToPath } from "node:url";

function buildTestAlert({
    severity = "warning",
    alertname = "AIStudyOSTestAlert",
} = {}) {
    const now = new Date();
    const startsAt = now.toISOString();
    return [
        {
            labels: {
                alertname,
                severity,
            },
            annotations: {
                summary: "AI StudyOS test alert",
                description:
                    "This alert was sent locally to verify Alertmanager notification routing.",
            },
            startsAt,
            endsAt: new Date(
                now.getTime() + 5 * 60 * 1000,
            ).toISOString(),
        },
    ];
}

async function sendTestAlert({
    alertmanagerUrl =
        process.env.ALERTMANAGER_URL || "http://127.0.0.1:9093",
    severity = "warning",
} = {}) {
    const response = await fetch(
        `${alertmanagerUrl.replace(/\/+$/, "")}/api/v2/alerts`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(buildTestAlert({ severity })),
        },
    );

    if (!response.ok) {
        const body = await response.text();
        throw new Error(
            `Alertmanager returned HTTP ${response.status}: ${body}`,
        );
    }

    return response.status;
}

export { buildTestAlert, sendTestAlert };

const isMainModule =
    process.argv[1] &&
    fileURLToPath(import.meta.url) === process.argv[1];

if (isMainModule) {
    sendTestAlert()
        .then((status) => {
            console.log(`Test alert accepted by Alertmanager (HTTP ${status}).`);
        })
        .catch((error) => {
            console.error(error.message);
            process.exitCode = 1;
        });
}
