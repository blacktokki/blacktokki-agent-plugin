import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("CI는 외부 스킬의 소스가 없는 상태에서 플러그인과 설치 동작을 검사한다", async () => {
  const workflow = await readFile(new URL("../../.github/workflows/verify.yml", import.meta.url), "utf8");
  assert.match(workflow, /pull_request:/u);
  assert.match(workflow, /push:[\s\S]*branches: \[main\]/u);
  assert.match(workflow, /uses: actions\/checkout@v4/u);
  assert.match(workflow, /uses: actions\/setup-node@v5[\s\S]*node-version: '24'/u);
  assert.ok(workflow.includes("run: node scripts/check-public-files.mjs"));
  assert.ok(workflow.includes("run: node --test scripts/__tests__/*.test.mjs"));
  assert.ok(workflow.includes("run: node scripts/evaluate-harness.mjs check"));
  assert.doesNotMatch(workflow, /skills\/harness-diagnostics\//u);
  assert.deepEqual(workflow.match(/\bnpm\b.*/gu), ["npm ci --ignore-scripts"]);
  assert.doesNotMatch(workflow, /secrets\./u);
});
