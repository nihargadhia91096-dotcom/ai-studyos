import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import test from "node:test";
import {
    buildTestAlert,
    sendTestAlert,
} from "../src/scripts/send-test-alert.js";

test("Prometheus routes alerts to Alertmanager", async () => {
    const config = await readFile(
        new URL("../deploy/prometheus.yml", import.meta.url),
        "utf8",
    );

    assert.match(config, /alerting:/);
    assert.match(config, /alertmanager:9093/);
});

test("Alertmanager config defines warning and critical routes", async () => {
    const config = await readFile(
        new URL("../deploy/alertmanager.yml", import.meta.url),
        "utf8",
    );

    assert.match(config, /severity="critical"/);
    assert.match(config, /severity="warning"/);
    assert.match(config, /receiver: "critical"/);
    assert.match(config, /receiver: "warning"/);
});

test("Alertmanager entrypoint supports an optional Slack webhook", async () => {
    const [entrypointBuffer, compose] = await Promise.all([
        readFile(
            new URL("../deploy/alertmanager-entrypoint.sh", import.meta.url),
        ),
        readFile(
            new URL("../compose.yaml", import.meta.url),
            "utf8",
        ),
    ]);
    const entrypoint = entrypointBuffer.toString("utf8");

    assert.equal(entrypoint.includes("\r"), false);
    assert.match(entrypoint, /hooks\.slack\.com/);
    assert.match(entrypoint, /send_resolved: true/);
    assert.match(compose, /SLACK_WEBHOOK_URL:\s*\$\{SLACK_WEBHOOK_URL:-\}/);
});

test("Test alert payload uses warning or critical severity", () => {
    const warning = buildTestAlert({ severity: "warning" });
    const critical = buildTestAlert({
        severity: "critical",
        alertname: "AIStudyOSCriticalTest",
    });

    assert.equal(warning[0].labels.severity, "warning");
    assert.equal(warning[0].labels.alertname, "AIStudyOSTestAlert");
    assert.equal(critical[0].labels.severity, "critical");
    assert.equal(critical[0].labels.alertname, "AIStudyOSCriticalTest");
    assert.equal(typeof warning[0].startsAt, "string");
});

test("Test alert payload rejects unsupported severity", () => {
    assert.throws(
        () => buildTestAlert({ severity: "info" }),
        /severity must be warning or critical/,
    );
});

test("Test alert rejects unsafe Alertmanager URLs before sending", async () => {
    await assert.rejects(
        sendTestAlert({ alertmanagerUrl: "ftp://alertmanager.example" }),
        /must use HTTP or HTTPS/,
    );
    await assert.rejects(
        sendTestAlert({ alertmanagerUrl: "http://user:secret@localhost:9093" }),
        /must not contain credentials/,
    );
});

test("Grafana credentials are required instead of falling back to defaults", async () => {
    const [compose, envExample] = await Promise.all([
        readFile(
            new URL("../compose.yaml", import.meta.url),
            "utf8",
        ),
        readFile(
            new URL("../.env.example", import.meta.url),
            "utf8",
        ),
    ]);

    assert.match(
        compose,
        /GF_SECURITY_ADMIN_USER:\s*\$\{GRAFANA_ADMIN_USER:\?Set GRAFANA_ADMIN_USER\}/,
    );
    assert.match(
        compose,
        /GF_SECURITY_ADMIN_PASSWORD:\s*\$\{GRAFANA_ADMIN_PASSWORD:\?Set GRAFANA_ADMIN_PASSWORD\}/,
    );
    assert.match(envExample, /GRAFANA_ADMIN_PASSWORD=replace-with-a-long-random-secret/);
    assert.doesNotMatch(compose, /GF_SECURITY_ADMIN_PASSWORD:\s*\$\{[^}]*:-change-me\}/);
});

test("Test alert reads severity and creates unique Alertmanager alerts", async () => {
    const receivedAlerts = [];
    let requestPath;
    const server = createServer(async (request, response) => {
        requestPath = request.url;
        const chunks = [];
        for await (const chunk of request) {
            chunks.push(chunk);
        }
        receivedAlerts.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        response.writeHead(200);
        response.end();
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const previousSeverity = process.env.ALERTMANAGER_TEST_SEVERITY;
    process.env.ALERTMANAGER_TEST_SEVERITY = "critical";

    try {
        const first = await sendTestAlert({
            alertmanagerUrl: `http://127.0.0.1:${server.address().port}/proxy/`,
            requestTimeoutMs: 1_000,
        });
        const second = await sendTestAlert({
            alertmanagerUrl: `http://127.0.0.1:${server.address().port}/proxy/`,
            requestTimeoutMs: 1_000,
        });

        assert.equal(first.status, 200);
        assert.equal(second.status, 200);
        assert.equal(requestPath, "/proxy/api/v2/alerts");
        assert.match(first.alertname, /^AIStudyOSTestAlert-[0-9a-f-]{36}$/);
        assert.notEqual(first.alertname, second.alertname);
        assert.equal(receivedAlerts[0][0].labels.alertname, first.alertname);
        assert.equal(receivedAlerts[0][0].labels.severity, "critical");
        assert.equal(receivedAlerts[1][0].labels.alertname, second.alertname);
        assert.equal(receivedAlerts[1][0].labels.severity, "critical");
    } finally {
        if (previousSeverity === undefined) {
            delete process.env.ALERTMANAGER_TEST_SEVERITY;
        } else {
            process.env.ALERTMANAGER_TEST_SEVERITY = previousSeverity;
        }
        server.close();
        await once(server, "close");
    }
});

test("Test alert request fails explicitly when Alertmanager times out", async () => {
    const server = createServer(() => {});
    server.listen(0, "127.0.0.1");
    await once(server, "listening");

    try {
        await assert.rejects(
            sendTestAlert({
                alertmanagerUrl: `http://127.0.0.1:${server.address().port}`,
                requestTimeoutMs: 20,
            }),
            /timed out after 20 ms/,
        );
    } finally {
        server.closeAllConnections();
        server.close();
        await once(server, "close");
    }
});
