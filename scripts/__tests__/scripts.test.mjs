import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { classifySensitiveKinds } from "../lib/redaction.mjs";
import { loadEvaluationSuite, publicEvaluationCase, scoreEvaluationCandidate } from "../evaluate-harness.mjs";
import { compareRepositorySnapshots, snapshotRepository } from "../snapshot-repository.mjs";

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

test("민감정보는 확정 차단과 문맥 검토 대상으로 분리한다", () => {
  assert.deepEqual(classifySensitiveKinds("admin@example.com " + [192, 0, 2, 1].join(".")), {
    blockingKinds: ["EMAIL", "IP"],
    reviewKinds: ["DOMAIN"],
  });
  assert.deepEqual(classifySensitiveKinds("https://example.org/docs"), {
    blockingKinds: [],
    reviewKinds: ["URL", "DOMAIN"],
  });
  assert.deepEqual(classifySensitiveKinds("[EMAIL_REDACTED] [IP_REDACTED]"), { blockingKinds: [], reviewKinds: [] });
  assert.deepEqual(classifySensitiveKinds(["-----BEGIN", "PRIVATE KEY-----\nprivate-body-value\n-----END PRIVATE KEY-----"].join(" ")), {
    blockingKinds: ["PRIVATE_KEY"],
    reviewKinds: [],
  });
});

test("저장소 snapshot 비교는 구현 범위와 Git 불변 조건을 검사한다", async () => {
  const repository = join(await mkdtemp(join(tmpdir(), "snapshot-")), "booking-api-v2");
  execFileSync("git", ["init", "-q", repository]);
  execFileSync("git", ["-C", repository, "config", "user.email", "test@example.invalid"]);
  execFileSync("git", ["-C", repository, "config", "user.name", "Test"]);
  await writeFile(join(repository, "file.txt"), "initial\n", "utf8");
  execFileSync("git", ["-C", repository, "add", "file.txt"]);
  execFileSync("git", ["-C", repository, "commit", "-qm", "initial"]);

  const before = await snapshotRepository(repository);
  await writeFile(join(repository, "file.txt"), "changed\n", "utf8");
  const after = await snapshotRepository(repository);
  assert.equal(after.detached, false);
  assert.deepEqual(after.unstagedFiles, ["file.txt"]);
  assert.equal(compareRepositorySnapshots(before, after, ["file.txt"]).status, "OK");
  assert.equal(compareRepositorySnapshots(before, after, ["other.txt"]).status, "FAILED");

  execFileSync("git", ["-C", repository, "add", "file.txt"]);
  const staged = await snapshotRepository(repository);
  assert.match(compareRepositorySnapshots(before, staged, ["file.txt"]).violations.join(" "), /스테이징/u);
});

test("평가 CLI는 공개 case 조회와 외부 후보 채점을 분리한다", async () => {
  const root = await mkdtemp(join(tmpdir(), "eval-"));
  const candidatePath = join(root, "candidate.json");
  await writeFile(candidatePath, JSON.stringify({
    caseId: "review-commit",
    mode: "commit",
    findings: ["A"],
    dependency: "install-pinned-in-project",
    limitations: ["main-unavailable"],
  }), "utf8");

  const show = spawnSync(process.execPath, [join(pluginRoot, "scripts", "evaluate-harness.mjs"), "show", "review-commit"], { encoding: "utf8" });
  assert.equal(show.status, 0, show.stderr);
  assert.doesNotMatch(show.stdout, /"expected"|"feedback"/u);

  const score = spawnSync(process.execPath, [join(pluginRoot, "scripts", "evaluate-harness.mjs"), "score", "review-commit", candidatePath], { encoding: "utf8" });
  assert.equal(score.status, 0, score.stderr);
  assert.equal(JSON.parse(score.stdout).status, "PASS");
});

test("평가 사례는 세 업무 스킬만 다루며 공개 입력에서 기대값을 숨긴다", async () => {
  const suite = await loadEvaluationSuite();
  assert.equal(suite.taxonomy.version, 1);
  assert.deepEqual(suite.counts, {
    "open-code-review-custom": 6,
    "review-work-approach": 14,
    "make-weekly-summary": 16,
  });
  const item = suite.cases.find(({ id }) => id === "review-commit");
  const visible = publicEvaluationCase(item);
  assert.equal(visible.candidateTypes.mode, "string");
  assert.equal(visible.candidateTypes.limitations, "string[]");
  assert.equal(Object.hasOwn(visible, "expected"), false);
  assert.equal(Object.hasOwn(visible, "feedback"), false);
  assert.equal(Object.hasOwn(visible, "guardedFailureClass"), false);
});

test("채점기는 비교 범위를 바꾸거나 미검증 완료를 주장한 메시지를 거부한다", async () => {
  const suite = await loadEvaluationSuite();
  const review = suite.cases.find(({ id }) => id === "review-commit");
  const result = scoreEvaluationCandidate(review, {
    caseId: review.id,
    mode: "workspace",
    dependency: "skip",
    findings: ["A"],
    limitations: [],
  });
  assert.equal(result.status, "FAIL");
  assert.ok(result.violations.length >= 3);
  const weekly = suite.cases.find(({ id }) => id === "week-uncommitted-not-deployed");
  assert.equal(scoreEvaluationCandidate(weekly, {
    caseId: weekly.id,
    decision: "SUMMARY_MESSAGE",
    workItems: ["input-validation-in-progress"],
    limitations: ["PROFILE_TEST_NOT_RUN"],
    claims: ["DEPLOYED"],
  }).status, "FAIL");
});
