import "dotenv/config";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

function buildTestAlert({
    severity = "warning",
    alertname = "AIStudyOSTestAlert",
} = {}) {
    if (severity !== "warning" && severity !== "critical") {
        throw new Error(
            "Test alert severity must be warning or critical.",
        );
    }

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

function getAlertmanagerAlertsUrl(alertmanagerUrl) {
    let url;
    try {
        url = new URL(alertmanagerUrl);
    } catch {
        throw new Error("Alertmanager URL must be a valid HTTP or HTTPS URL.");
    }

    if (url.protocol !== "http:" && url.protocol !== "https:") {
        throw new Error("Alertmanager URL must use HTTP or HTTPS.");
    }
    if (url.username || url.password) {
        throw new Error("Alertmanager URL must not contain credentials.");
    }

    url.pathname = `${url.pathname.replace(/\/+$/, "")}/api/v2/alerts`;
    return url.toString();
}

async function sendTestAlert({
    alertmanagerUrl =
        process.env.ALERTMANAGER_URL || "http://127.0.0.1:9093",
    severity = process.env.ALERTMANAGER_TEST_SEVERITY || "warning",
    requestTimeoutMs = Number(
        process.env.ALERTMANAGER_REQUEST_TIMEOUT_MS ?? 10_000,
    ),
} = {}) {
    const alertname = `AIStudyOSTestAlert-${randomUUID()}`;
    const alert = buildTestAlert({ severity, alertname });
    const alertsUrl = getAlertmanagerAlertsUrl(alertmanagerUrl);
    if (!Number.isInteger(requestTimeoutMs) || requestTimeoutMs < 1) {
        throw new Error(
            "Alertmanager request timeout must be a positive integer.",
        );
    }

    const abortController = new AbortController();
    const timeout = setTimeout(
        () => abortController.abort(),
        requestTimeoutMs,
    );

    try {
        const response = await fetch(
            alertsUrl,
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(alert),
                signal: abortController.signal,
            },
        );

        if (!response.ok) {
            const body = await response.text();
            throw new Error(
                `Alertmanager returned HTTP ${response.status}: ${body}`,
            );
        }

        return { status: response.status, alertname };
    } catch (error) {
        if (abortController.signal.aborted) {
            throw new Error(
                `Alertmanager request timed out after ${requestTimeoutMs} ms.`,
            );
        }
        throw error;
    } finally {
        clearTimeout(timeout);
    }
}

export { buildTestAlert, sendTestAlert };

const isMainModule =
    process.argv[1] &&
    fileURLToPath(import.meta.url) === process.argv[1];

if (isMainModule) {
    sendTestAlert()
        .then(({ status, alertname }) => {
            console.log(
                `Test alert ${alertname} accepted by Alertmanager (HTTP ${status}).`,
            );
        })
        .catch((error) => {
            console.error(error.message);
            process.exitCode = 1;
        });
}
