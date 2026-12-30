import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse, stringify } from "yaml";
import { parseEvaluationMarkdown } from "../lib/evaluation-case.mjs";
import { classifySensitiveKinds } from "../lib/redaction.mjs";
import { loadEvaluationSuite, publicEvaluationCase, scoreEvaluationCandidate } from "../evaluate-harness.mjs";
import { WORKLOG_DIRECTION_GUIDANCE, WORKLOG_LINK_GUIDANCE } from "../worklog.mjs";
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
  const repository = join(await mkdtemp(join(tmpdir(), "snapshot-")), "product-api-v2");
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

test("평가 CLI는 공개 case 조회와 외부 후보 채점을 분리한다", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "eval-"));
  t.after(() => rm(root, { recursive: true, force: true }));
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

  const cli = join(pluginRoot, "scripts", "evaluate-harness.mjs");
  const list = JSON.parse(execFileSync(process.execPath, [cli, "list"], { encoding: "utf8" }));
  assert.deepEqual(list.find(({ id }) => id === "worklog-inline-links"), {
    id: "worklog-inline-links", type: "mcp", target: "write-worklog", mode: "manual",
  });
  const manual = spawnSync(process.execPath, [cli, "score", "worklog-inline-links", candidatePath], { encoding: "utf8" });
  assert.equal(manual.status, 1);
  assert.match(manual.stderr, /수동 검토/u);
});

test("평가 대상과 검토 방식을 구분하고 모든 공개 입력에서 기대값을 숨긴다", async () => {
  const suite = await loadEvaluationSuite();
  assert.equal(suite.taxonomy.version, 1);
  for (const entry of suite.cases) {
    const visible = publicEvaluationCase(entry);
    for (const key of ["expected", "guardedFailureClass", "feedback", "contrastOf", "scope"]) {
      assert.equal(Object.hasOwn(visible, key), false, entry.id);
    }
    if (entry.mode === "manual") {
      assert.equal(Object.hasOwn(visible, "candidateFields"), false);
      assert.throws(() => scoreEvaluationCandidate(entry, {}), /수동 검토/u);
    }
    if (entry.type === "mcp") {
      const guidance = entry.scope === "development-direction" ? WORKLOG_DIRECTION_GUIDANCE : WORKLOG_LINK_GUIDANCE;
      assert.equal(visible.task.guidance, guidance, entry.id);
    } else assert.equal(visible.task.guidance, undefined);
  }
  const item = suite.cases.find(({ id }) => id === "review-commit");
  const visible = publicEvaluationCase(item);
  assert.equal(visible.candidateTypes.mode, "string");
  assert.equal(visible.candidateTypes.limitations, "string[]");
});

test("원문에 포함된 제목, 여러 파일의 기대 본문과 변경 금지 경로를 보존한다", async () => {
  const { cases } = await loadEvaluationSuite();
  const links = cases.find(({ id }) => id === "distinguish-link-target-with-original-modifiers");
  assert.equal(links.contrastOf, "worklog-inline-links");
  assert.equal(links.task.otherSources.length, 2);
  assert.equal(links.expected.otherTexts.length, 2);
  assert.match(links.task.evidence[0], /\[발송 내역\]\(main\.md#/u);
  assert.match(links.expected.text, /\[재입고 알림 발송 내역\]/u);
  assert.doesNotMatch(JSON.stringify(publicEvaluationCase(links)), /\[재입고 알림 발송 내역\]|otherTexts|constraints/u);
  const docs = cases.find(({ id }) => id === "docs-only-link-scope");
  assert.deepEqual(docs.expected.unchangedPaths, docs.task.otherSources.map(({ path }) => path));
  const entry = cases.find(({ id }) => id === "first-keyword-in-its-definition-section");
  assert.match(entry.task.otherSources[0].text, /^## CORS 설정\n\n.+\n\n## 적용 배경/u);
  assert.equal(entry.expected.text, entry.task.source);
});

test("잘못된 frontmatter와 모호한 본문은 공개 입력을 생성하기 전에 거절한다", async () => {
  const file = join(pluginRoot, "evals", "unclassified", "docs-only-link-scope.md");
  const source = (await readFile(file, "utf8")).replaceAll("\r\n", "\n");
  const parsed = parseEvaluationMarkdown(source);
  assert.deepEqual(parseEvaluationMarkdown(source.replaceAll("\n", "\r\n")), parsed);
  for (const [before, after] of [
    ["version: 1", "version: 2"], ["mode: manual", "mode: unknown"], ["mode: manual", "mode: scored"],
    ["version: 1", "version: 1\nmode: manual"], ["version: 1", "version: 1\nexpected: {}"],
    ["## 근거", "## 작업 요청"], ["## 기대 결과", "## 미지정"], ["- README.md\n", "- unknown.md\n"],
    ["````markdown", "```markdown"],
  ]) {
    const changed = source.replace(before, after);
    assert.notEqual(changed, source);
    assert.throws(() => parseEvaluationMarkdown(changed), Error, after);
  }
  for (const field of ["target", "type", "id", "skill"]) {
    assert.throws(() => parseEvaluationMarkdown(source.replace("version: 1", "version: 1\n" + field + ": fake")), /frontmatter/u);
  }
});

async function temporaryCases(t) {
  const root = await mkdtemp(join(tmpdir(), "eval-cases-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const casesRoot = join(root, "evals");
  await cp(join(pluginRoot, "evals"), casesRoot, { recursive: true });
  return casesRoot;
}

test("평가 루트에서는 일반 파일 README.md만 안내 문서로 제외한다", async (t) => {
  const casesRoot = await temporaryCases(t);
  const guide = join(casesRoot, "README.md");
  await writeFile(guide, "# 평가 안내\n");
  await loadEvaluationSuite({ casesRoot });

  const misplaced = join(casesRoot, "misplaced.md");
  await rename(guide, misplaced);
  await assert.rejects(loadEvaluationSuite({ casesRoot }), /알 수 없는 평가 대상입니다: misplaced\.md/u);
  await rm(misplaced);
  await mkdir(guide);
  await assert.rejects(loadEvaluationSuite({ casesRoot }), /알 수 없는 평가 대상입니다: README\.md/u);
});

test("폴더명 충돌, 미등록 대상, 중복 ID와 잘못된 대조 사례를 거절한다", async (t) => {
  const casesRoot = await temporaryCases(t);
  const mcpPath = join(casesRoot, "..", "mcp.json");
  for (const name of ["unclassified", "review-work-approach"]) {
    await writeFile(mcpPath, JSON.stringify({ mcpServers: { [name]: {} } }));
    await assert.rejects(loadEvaluationSuite({ casesRoot, mcpPath }), /충돌/u);
  }
  const extra = join(casesRoot, "unknown");
  await mkdir(extra);
  await assert.rejects(loadEvaluationSuite({ casesRoot }), /알 수 없는 평가 대상/u);
  await rm(extra, { recursive: true });
  const file = join(casesRoot, "unclassified", "review-commit.md");
  await cp(join(casesRoot, "open-code-review-custom", "review-commit.md"), file);
  await assert.rejects(loadEvaluationSuite({ casesRoot }), /중복 평가 case ID/u);
  await rm(file);
  await rm(join(casesRoot, "write-worklog", "worklog-inline-links.md"));
  await assert.rejects(loadEvaluationSuite({ casesRoot }), /contrastOf/u);
});

test("빈 평가 폴더와 수동 사례만 있는 스킬을 허용하고 검토 방식을 유지한다", async (t) => {
  const casesRoot = await mkdtemp(join(tmpdir(), "eval-cases-"));
  t.after(() => rm(casesRoot, { recursive: true, force: true }));
  await loadEvaluationSuite({ casesRoot });

  const skill = join(casesRoot, "open-code-review-custom");
  await mkdir(skill);
  await cp(join(pluginRoot, "evals", "unclassified", "development-feedback.md"), join(skill, "development-feedback.md"));
  const { cases } = await loadEvaluationSuite({ casesRoot });
  const moved = cases.find(({ id }) => id === "development-feedback");
  assert.equal(moved.skill, "open-code-review-custom");
  assert.equal(moved.mode, "manual");
});

test("모든 대상의 채점·수동 사례를 합쳐 64개까지 허용한다", async (t) => {
  const casesRoot = await mkdtemp(join(tmpdir(), "eval-cases-"));
  t.after(() => rm(casesRoot, { recursive: true, force: true }));
  const skill = join(casesRoot, "open-code-review-custom");
  const common = join(casesRoot, "unclassified");
  await mkdir(skill);
  await mkdir(common);
  const scored = await readFile(join(pluginRoot, "evals", "open-code-review-custom", "review-commit.md"));
  const manual = join(pluginRoot, "evals", "unclassified", "development-feedback.md");
  for (let i = 1; i <= 63; i++) await writeFile(join(skill, `review-${i}.md`), scored);
  await cp(manual, join(common, "one.md"));
  await loadEvaluationSuite({ casesRoot });

  await cp(manual, join(common, "two.md"));
  await assert.rejects(loadEvaluationSuite({ casesRoot }), /최대 64개.*현재 65개/u);
});

test("수동 사례에도 민감정보와 실제 관찰 횟수 경계를 적용한다", async (t) => {
  const casesRoot = await temporaryCases(t);
  const file = join(casesRoot, "unclassified", "development-feedback.md");
  const source = await readFile(file, "utf8");
  for (const [replacement, error] of [
    ["origin: sanitized-user-feedback", /occurrences/u],
    ["origin: synthetic # https://example.org", /placeholder/u],
    ["origin: synthetic\n  promotion: SKILL_POLICY", /YAML/u],
  ]) {
    await writeFile(file, source.replace("origin: synthetic", replacement));
    await assert.rejects(loadEvaluationSuite({ casesRoot }), error);
  }
});

test("내장 실패 분류는 허용된 승격 조합과 반복된 실제 피드백만 인정한다", async (t) => {
  const casesRoot = await temporaryCases(t);
  const file = join(casesRoot, "open-code-review-custom", "review-commit.md");
  const [, header, body] = (await readFile(file, "utf8")).replaceAll("\r\n", "\n").split(/^---\n/mu);
  const item = parse(header);
  async function check(failure, promotion, occurrences = 2, origin = "sanitized-user-feedback") {
    item.guardedFailureClass = failure;
    Object.assign(item.feedback, { promotion, occurrences, origin });
    await writeFile(file, "---\n" + stringify(item) + "---\n" + body);
    return loadEvaluationSuite({ casesRoot });
  }

  await check("RULE_FAILURE", "VALIDATOR_RULE");
  await check("SEMANTIC_FAILURE", "SKILL_POLICY");
  await assert.rejects(check("UNKNOWN", "EVAL_ONLY"), /알 수 없는 실패 분류/u);
  await assert.rejects(check("RULE_FAILURE", "SKILL_POLICY"), /허용되지 않은 승격/u);
  await assert.rejects(check("SEMANTIC_FAILURE", "VALIDATOR_RULE"), /허용되지 않은 승격/u);
  await assert.rejects(check("RULE_FAILURE", "VALIDATOR_RULE", 1), /반복 증거/u);
  await assert.rejects(check("SEMANTIC_FAILURE", "SKILL_POLICY", 2, "synthetic"), /실제 피드백/u);
  for (const failure of ["CONTEXT_FAILURE", "TOOL_FAILURE", "USER_PREFERENCE_CHANGE", "ENVIRONMENT_FAILURE"]) {
    await check(failure, "EVAL_ONLY");
    await assert.rejects(check(failure, "SKILL_POLICY"), /허용되지 않은 승격/u);
    await assert.rejects(check(failure, "VALIDATOR_RULE"), /허용되지 않은 승격/u);
  }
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
