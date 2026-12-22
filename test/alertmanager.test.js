import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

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
