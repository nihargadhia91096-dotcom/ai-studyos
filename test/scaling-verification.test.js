import assert from "node:assert/strict";
import test from "node:test";
import {
    formatScalingReport,
    verifyScalingConfig,
} from "../src/scripts/verify-scaling.js";

test("scaling verifier calculates aggregate PostgreSQL connections", () => {
    const result = verifyScalingConfig({
        apiReplicas: 3,
        workerReplicas: 2,
        apiPoolMax: 5,
        workerPoolMax: 2,
        postgresMaxConnections: 100,
    });

    assert.equal(result.apiConnections, 15);
    assert.equal(result.workerConnections, 4);
    assert.equal(result.applicationConnections, 19);
    assert.equal(result.availableConnections, 90);
    assert.equal(result.safe, true);
});

test("scaling verifier rejects an unsafe replica pool configuration", () => {
    const result = verifyScalingConfig({
        apiReplicas: 20,
        workerReplicas: 10,
        apiPoolMax: 5,
        workerPoolMax: 2,
        postgresMaxConnections: 100,
    });

    assert.equal(result.applicationConnections, 120);
    assert.equal(result.safe, false);
});

test("scaling report includes API and worker connection totals", () => {
    const report = formatScalingReport(
        verifyScalingConfig({
            apiReplicas: 2,
            workerReplicas: 1,
            apiPoolMax: 5,
            workerPoolMax: 2,
            postgresMaxConnections: 100,
        }),
    );

    assert.match(report, /API replicas: 2/);
    assert.match(report, /Worker replicas: 1/);
    assert.match(report, /Status: SAFE/);
});
