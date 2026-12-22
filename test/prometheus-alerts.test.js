import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("Prometheus configuration loads alert rules", async () => {
    const config = await readFile(
        new URL("../deploy/prometheus.yml", import.meta.url),
        "utf8",
    );

    assert.match(config, /rule_files:/);
    assert.match(config, /\/etc\/prometheus\/alerts\.yml/);
});

test("Prometheus alerts cover API and PDF worker failures", async () => {
    const rules = await readFile(
        new URL("../deploy/prometheus-alerts.yml", import.meta.url),
        "utf8",
    );

    assert.match(rules, /AIStudyOSHigh5xxRate/);
    assert.match(rules, /AIStudyOSHighLatency/);
    assert.match(rules, /AIStudyOSMetricsTargetDown/);
    assert.match(rules, /AIStudyOSPDFWorkerFailures/);
});
