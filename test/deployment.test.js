import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("deployment runs migrations once before API startup", async () => {
    const [dockerfile, render] = await Promise.all([
        readFile(
            new URL("../Dockerfile", import.meta.url),
            "utf8",
        ),
        readFile(
            new URL("../render.yaml", import.meta.url),
            "utf8",
        ),
    ]);

    assert.match(dockerfile, /CMD \["node", "src\/app\.js"\]/);
    assert.doesNotMatch(dockerfile, /migrate deploy/);
    assert.match(render, /preDeployCommand: npx prisma migrate deploy/);
});
