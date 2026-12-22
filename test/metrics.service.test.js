import assert from "node:assert/strict";
import test from "node:test";
import {
    getMetrics,
    getMetricsContentType,
    register,
} from "../src/services/metrics.service.js";

test("Prometheus metrics endpoint exposes default and application metrics", async () => {
    const metrics = await getMetrics();

    assert.match(getMetricsContentType(), /text\/plain/);
    assert.match(metrics, /process_cpu_user_seconds/);
    assert.match(metrics, /studyos_http_requests_total/);
    assert.match(metrics, /studyos_http_request_duration_seconds/);
    assert.match(metrics, /studyos_pdf_queue_jobs_total/);
    assert.ok(register.getSingleMetric("studyos_rag_requests_total"));
});
