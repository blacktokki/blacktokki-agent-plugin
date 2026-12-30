import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { renameSync, writeFileSync } from "node:fs";
import { link, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteFixture as DatabaseSync, sqliteTestOptions } from "./sqlite-fixture.mjs";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

import { validateWorklogContent } from "../worklog.mjs";
import { collect as collectMetadata, withWorklogLock } from "../worklog-metadata.mjs";
import { collectLocked, collectWorklogs } from "../worklog-integration.mjs";
import { checkout_candidates, command_scope, database_turn_bounds, file_evidence, in_repository, mark_paths, message_metrics, new_turn, stable_checkout } from "../lib/worklog-lib.mjs";

const metadata = fileURLToPath(new URL("../worklog-metadata.mjs", import.meta.url));
const branch = "feature/example";
const dataRoot = ".agents/plugins/blacktokki-agent-plugin/data";
const fileLink = process.platform === "win32" ? link : symlink;
const body = `# Worklog: ${branch}\n\n## 2026-01-01 첫 작업\n\n경계를 확인했다.\n\n### 변경 사항\n\n- 값을 수정했다.\n\n### 검증 결과\n\n- 검사를 통과했다.\n\n## 2026-01-02 후속 작업\n\n후속 검증을 마쳤다.\n\n### 변경 사항\n\n- 경계를 보완했다.\n\n### 검증 결과\n\n- 검사를 통과했다.\n`;

async function fixture(t, repositoryName = "product-api-v2") {
  const root = await mkdtemp(join(tmpdir(), "worklog-metadata-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repository = join(root, repositoryName), sessions = join(root, "source");
  const worklogs = join(root, dataRoot, "worklogs", repositoryName);
  await mkdir(repository, { recursive: true });
  await mkdir(worklogs, { recursive: true });
  await mkdir(join(sessions, "sessions"), { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repository]);
  const path = join(worklogs, "feature__example.md");
  await writeFile(path, body);
  return { root, repository, sessions, path, worklogs };
}

function row(type, timestamp, payload) { return { type, timestamp, payload }; }

function ask(stamp, id, count = 1, name = "request_user_input_async") {
  const questions = Array.from({ length: count }, (_, i) => ({ title: "선택 " + i }));
  return row("response_item", stamp, { type: "function_call", call_id: id, name, arguments: JSON.stringify({ questions }) });
}

function replyTo(id, index = 0) {
  const questionItemId = JSON.stringify(["request_user_input_async", id, index]);
  return "<send_user_message_question_reply>" + JSON.stringify([{ questionItemId, question: "선택", answer: "답" }]) +
    "</send_user_message_question_reply>";
}

test("특수문자 파일명의 worklog 변경은 H1에서 작업 브랜치를 식별한다", async (t) => {
  const f = await fixture(t);
  const selected = "feature/한글,50%#값+(검증)";
  const worklogs = await realpath(f.worklogs);
  const path = join(worklogs, "feature__한글,50%#값+(검증).md");
  const [scoped, branches] = file_evidence({
    status: "completed",
    changes: [{ path, diff: `+# Worklog: ${selected}\n` }],
  }, f.repository, f.repository, new Map(), worklogs);
  assert.equal(scoped, true);
  assert.deepEqual(branches, new Set([selected]));
});

async function integrationFixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "worklog-integration-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repository = join(root, "product-api-v2"), sessions = join(root, "source");
  const plugin = join(repository, ".agents", "skills");
  await mkdir(plugin, { recursive: true });
  const central = join(root, dataRoot, "worklogs");
  const metrics = join(root, dataRoot, "metric");
  const logs = join(central, "product-api-v2");
  await mkdir(join(sessions, "sessions"), { recursive: true });
  for (const name of ["product-api-v2", "product-api-v1"]) {
    const path = join(root, name);
    await mkdir(path, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", branch, path]);
  }
  await mkdir(logs, { recursive: true });
  const path = join(logs, "feature__example.md");
  await writeFile(path, body);
  return { root, repository, sessions, plugin, central, logs, path, metrics, metric: join(metrics, "feature__example.json") };
}

function repositoryEvidence(f, targets, stamp = "2026-01-01T00:00:01Z") {
  return targets.map((target) => row("event_msg", stamp, { type: "item_completed", item: {
    type: "CommandExecution", cwd: join(f.root, target), command: "git branch --show-current", aggregatedOutput: branch, exitCode: 0,
  } }));
}

test("비 Git 작업공간의 같은 브랜치는 저장소별 YAML과 중복 제거한 공통 JSON을 갱신한다", async (t) => {
  const f = await integrationFixture(t);
  const other = join(f.central, "product-api-v1");
  await mkdir(other);
  const path = join(other, "feature__example.md");
  await writeFile(path, body);
  const rows = turn("shared", "2026-01-01T00:00:00Z", "2026-01-01T00:00:10Z", "공통", [{ type: "input_file", data: "secret" }]);
  rows.splice(2, 0, ...repositoryEvidence(f, ["product-api-v2", "product-api-v1"]), ask("2026-01-01T00:00:03Z", "shared-ask", 2));
  await session(f, "shared-id", rows, "vscode", null, f.root);
  await session(f, "own-id", turn("own", "2026-01-01T00:00:05Z", "2026-01-01T00:00:15Z", "개별"));
  const cli = fileURLToPath(new URL("../worklog.mjs", import.meta.url));
  const run = () => JSON.parse(execFileSync(process.execPath,
    [cli, "metadata", f.repository, f.sessions, "--workspace", f.root], { cwd: f.repository, encoding: "utf8" }));
  assert.equal(run().files, 2);
  const fromWorkspace = JSON.parse(execFileSync(process.execPath,
    [cli, "metadata", f.root, f.sessions, "--workspace", f.root], { cwd: f.repository, encoding: "utf8" }));
  assert.equal(fromWorkspace.files, 2);
  const standalone = JSON.parse(execFileSync(process.execPath,
    [metadata, "--repository", f.repository, "--worklogs", f.logs, "--session-root", f.sessions], { encoding: "utf8" }));
  assert.equal(standalone.files, 2);
  assert.deepEqual((await readdir(f.central)).sort(), ["product-api-v1", "product-api-v2"]);
  assert.deepEqual(await readdir(f.metrics), ["feature__example.json"]);
  assert.deepEqual(await readdir(other), ["feature__example.md"]);
  assert.deepEqual(await readdir(f.logs), ["feature__example.md"]);
  const date = "2026-01-01";
  assert.match(dateBlock(await readFile(f.path, "utf8"), date), /sessions: 2\s+input_messages: 2/u);
  assert.match(dateBlock(await readFile(path, "utf8"), date), /sessions: 1\s+input_messages: 1/u);
  const before = await readFile(f.metric, "utf8");
  assert.doesNotMatch(before, /shared-id|own-id|secret|공통|개별/u);
  const metrics = JSON.parse(before).worklog_metrics;
  assert.deepEqual(metrics.repositories[date], ["product-api-v1", "product-api-v2"]);
  assert.deepEqual(metrics.dates[date], {
    sessions: 2, input_messages: 2, input_message_bytes: 12, agent_questions: 2, file_attachments: 1,
    total_work_time_ms: 15000, concurrent_work_time_ms: 5000, data_completeness: true,
  });
  assert.equal(metrics.workspace_totals, undefined);
  await rm(join(f.sessions, "sessions", "shared-id.jsonl"));
  await rm(join(f.sessions, "sessions", "own-id.jsonl"));
  await writeFile(path, body);
  run();
  assert.equal(await readFile(f.metric, "utf8"), before);
  assert.match(dateBlock(await readFile(path, "utf8"), date), /sessions: null/u);
});

test("두 저장소에서 브랜치가 다르면 JSON을 분리하고 공통 입력과 시간은 하루에 한 번만 센다", async (t) => {
  const f = await integrationFixture(t);
  const other = join(f.central, "product-api-v1");
  await mkdir(other);
  await writeFile(join(other, "main.md"), body.replace(branch, "main"));
  const rows = turn("shared", "2026-01-01T00:00:00Z", "2026-01-01T00:00:10Z", "공통");
  const proof = repositoryEvidence(f, ["product-api-v2", "product-api-v1"]);
  proof[1].payload.item.aggregatedOutput = "main";
  rows.splice(2, 0, ...proof, ask("2026-01-01T00:00:02Z", "both", 2));
  await session(f, "shared-id", rows, "vscode", null, f.root);
  await collectWorklogs(f.repository, f.sessions, f.root);
  const dir = f.metrics, date = "2026-01-01";
  assert.deepEqual((await readdir(dir)).sort(), ["feature__example.json", "main.json"]);
  const first = JSON.parse(await readFile(f.metric, "utf8")).worklog_metrics;
  const main = JSON.parse(await readFile(join(dir, "main.json"), "utf8")).worklog_metrics;
  assert.deepEqual(main.repositories[date], ["product-api-v1"]);
  assert.deepEqual(first.repositories[date], ["product-api-v2"]);
  assert.equal(main.dates[date].input_messages, 1);
  assert.equal(first.dates[date].input_messages, 1);
  assert.deepEqual(first.workspace_totals[date], { task_count: 2, sessions: 1, input_messages: 1,
    input_message_bytes: 6, agent_questions: 2, total_work_time_ms: 10000, concurrent_work_time_ms: 0, data_completeness: true });
  assert.equal(main.dates[date].agent_questions, 2);
  assert.equal(first.dates[date].agent_questions, 2);
  assert.equal(main.workspace_totals, undefined);
});

test("알 수 없는 원본은 쓰기 전에 거부하고 명시한 외부 저장소만 연결한다", async (t) => {
  const f = await integrationFixture(t);
  const nested = join(f.root, "nested", "external");
  await mkdir(nested, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", nested]);
  const folder = join(f.central, "external");
  await mkdir(folder);
  await writeFile(join(folder, "main.md"), body.replace(branch, "main"));
  await assert.rejects(collectWorklogs(f.repository, f.sessions, f.root), /--repo/u);
  assert.equal(await readFile(f.path, "utf8"), body);
  assert.equal((await collectWorklogs(f.repository, f.sessions, f.root, [nested])).files, 2);
  const duplicate = join(f.root, "duplicate", "external");
  await mkdir(duplicate, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", duplicate]);
  await assert.rejects(collectWorklogs(f.repository, f.sessions, f.root, [nested, duplicate]), /같은 이름/u);
});

async function sharedFixture(t) {
  const f = await integrationFixture(t);
  await writeFile(join(f.repository, ".gitignore"), `/${dataRoot}/worklogs/\n/${dataRoot}/metric/\n`);
  const target = join(f.repository, ".agents/plugins/blacktokki-agent-plugin/data/worklogs/product-api-v2");
  await mkdir(join(target, ".."), { recursive: true });
  await rename(f.logs, target);
  await symlink(target, f.logs, "junction");
  return { ...f, target };
}

test("하위 작업공간은 기록과 지표가 모두 Git에서 제외된 경우에만 갱신한다", async (t) => {
  const f = await integrationFixture(t);
  const workspace = join(f.repository, "app");
  const logs = join(workspace, dataRoot, "worklogs/product-api-v2");
  const path = join(logs, "feature__example.md");
  const metrics = join(workspace, dataRoot, "metric");
  await mkdir(logs, { recursive: true });
  await writeFile(path, body);
  const ignore = join(f.repository, ".gitignore");
  const rule = (folder) => `/app/${dataRoot}/${folder}/\n`;
  const run = () => collectWorklogs(workspace, f.sessions, workspace);
  for (const missing of ["worklogs", "metric"]) {
    const before = rule(missing === "metric" ? "worklogs" : "metric");
    await writeFile(ignore, before);
    await assert.rejects(run(), new RegExp(missing, "u"));
    assert.equal(await readFile(ignore, "utf8"), before);
    assert.equal(await readFile(path, "utf8"), body);
    await assert.rejects(readdir(metrics), { code: "ENOENT" });
  }
  await writeFile(ignore, rule("worklogs") + rule("metric"));
  await assert.rejects(collectWorklogs(workspace, f.sessions, workspace, [], {
    capture() { writeFileSync(ignore, rule("worklogs")); },
  }), /metric/u);
  assert.equal(await readFile(path, "utf8"), body);
  await assert.rejects(readdir(metrics), { code: "ENOENT" });
  await writeFile(ignore, rule("worklogs") + rule("metric"));
  assert.equal((await run()).files, 1);
  assert.deepEqual(await readdir(metrics), ["feature__example.json"]);
  execFileSync("git", ["-C", workspace, "add", "-f", path]);
  await assert.rejects(run(), /worklogs/u);
});

test("지표 집계는 한 브랜치의 JSON만 다시 포함돼도 전체 기록을 보존한다", async (t) => {
  const f = await integrationFixture(t);
  const second = join(f.logs, "main.md");
  await writeFile(second, body.replace(branch, "main"));
  execFileSync("git", ["init", "-q", f.root]);
  const ignore = join(f.root, ".gitignore");
  const rules = `/${dataRoot}/worklogs/\n/${dataRoot}/metric/*\n`;
  const exposed = rules + `!/${dataRoot}/metric/main.json\n`;
  const run = (capture) => collectWorklogs(f.repository, f.sessions, f.root, [], { capture });
  await writeFile(ignore, exposed);
  await assert.rejects(run(() => assert.fail("보호되지 않은 파일이 있으면 집계 전에 중단해야 한다")), /metric/u);
  await assert.rejects(readdir(f.metrics), { code: "ENOENT" });
  await writeFile(ignore, rules);
  await assert.rejects(run(() => writeFileSync(ignore, exposed)), /metric/u);
  assert.equal(await readFile(f.path, "utf8"), body);
  assert.equal(await readFile(second, "utf8"), body.replace(branch, "main"));
  await assert.rejects(readdir(f.metrics), { code: "ENOENT" });
  await writeFile(ignore, rules);
  assert.equal((await run()).files, 2);
  const before = await readFile(join(f.metrics, "main.json"));
  await writeFile(ignore, exposed);
  await assert.rejects(run(), /metric/u);
  assert.deepEqual(await readFile(join(f.metrics, "main.json")), before);
});

test("링크한 원본에서 기록 파일을 다시 포함하면 YAML과 작업공간 JSON을 쓰지 않는다", async (t) => {
  const f = await sharedFixture(t);
  const logs = `/${dataRoot}/worklogs`;
  const repo = logs + "/product-api-v2";
  const rules = `${logs}/*\n!${repo}/\n${repo}/*\n`;
  const ignore = join(f.repository, ".gitignore");
  await writeFile(ignore, rules + `!${repo}/feature__example.md\n`);
  await assert.rejects(collectWorklogs(f.repository, f.sessions, f.root), /worklogs/u);
  assert.equal(await readFile(f.path, "utf8"), body);
  await assert.rejects(readdir(f.metrics), { code: "ENOENT" });
  await writeFile(ignore, rules);
  assert.equal((await collectWorklogs(f.repository, f.sessions, f.root)).files, 1);
  assert.deepEqual(await readdir(f.metrics), ["feature__example.json"]);
});

test("비 Git 작업공간에서도 중첩 저장소의 기록과 지표가 모두 보호돼야 집계한다", async (t) => {
  const f = await integrationFixture(t);
  const agents = join(f.root, ".agents");
  execFileSync("git", ["init", "-q", agents]);
  const run = () => collectWorklogs(f.repository, f.sessions, f.root);
  await assert.rejects(run(), /worklogs.*metric/u);
  assert.equal(await readFile(f.path, "utf8"), body);
  await assert.rejects(readdir(f.metrics), { code: "ENOENT" });
  const ignore = join(agents, ".gitignore");
  await writeFile(ignore, "/plugins/blacktokki-agent-plugin/data/worklogs/\n");
  await assert.rejects(run(), /metric/u);
  await writeFile(ignore, "/plugins/blacktokki-agent-plugin/data/\n");
  assert.equal((await run()).files, 1);
  assert.deepEqual(await readdir(f.metrics), ["feature__example.json"]);
  const before = await readFile(f.metric);
  execFileSync("git", ["init", "-q", f.metrics]);
  await assert.rejects(run(), /metric/u);
  assert.deepEqual(await readFile(f.metric), before);
});

test("링크한 원본의 중첩 Git 경계가 집계 도중 생기면 저장하지 않는다", async (t) => {
  const f = await sharedFixture(t);
  await assert.rejects(collectWorklogs(f.repository, f.sessions, f.root, [], {
    capture() { execFileSync("git", ["init", "-q", f.target]); },
  }), /worklogs/u);
  assert.equal(await readFile(f.path, "utf8"), body);
  await assert.rejects(readFile(f.metric), { code: "ENOENT" });
});

test("Git 밖에서 링크한 기록은 원본의 제외 규칙을 확인하고 지표는 작업공간에 둔다", async (t) => {
  const f = await sharedFixture(t);
  const ignore = join(f.repository, ".gitignore");
  await rm(ignore);
  const run = () => collectWorklogs(f.repository, f.sessions, f.root);
  await assert.rejects(run(), /worklogs/u);
  assert.equal(await readFile(f.path, "utf8"), body);
  await assert.rejects(readFile(f.metric), { code: "ENOENT" });
  await writeFile(ignore, `/${dataRoot}/worklogs/\n`);
  assert.equal((await run()).files, 1);
  assert.deepEqual(await readdir(f.metrics), ["feature__example.json"]);
});

test("작업공간의 기록 링크는 원본 YAML을 공유하고 통합 JSON은 호출한 작업공간에 둔다", async (t) => {
  const f = await sharedFixture(t);
  const second = join(f.central, "product-api-v1");
  await mkdir(second);
  await writeFile(join(second, "feature__example.md"), body);
  await session(f, "one", turn("one", "2026-01-01T00:00:00Z", "2026-01-01T00:00:03Z", "한 건"));
  assert.equal((await collectMetadata(f.repository, f.sessions, f.logs)).files, 2);
  const original = join(f.target, "feature__example.md");
  assert.match(dateBlock(await readFile(original, "utf8"), "2026-01-01"), /sessions: 1/u);
  assert.deepEqual(await readFile(f.path), await readFile(original));
  const members = async (path) => JSON.parse(await readFile(path, "utf8")).worklog_metrics.repositories["2026-01-01"];
  assert.deepEqual(await members(f.metric), ["product-api-v1", "product-api-v2"]);
  const local = join(f.repository, ".agents/plugins/blacktokki-agent-plugin/data/metric/feature__example.json");
  await assert.rejects(readFile(local), { code: "ENOENT" });
  await writeFile(original, body);
  const results = await Promise.all([collectWorklogs(f.root, f.sessions, f.root),
    collectWorklogs(f.repository, f.sessions, f.repository)]);
  assert.deepEqual(results.map(result => result.files), [2, 1]);
  assert.deepEqual(await members(local), ["product-api-v2"]);
  assert.deepEqual(await members(f.metric), ["product-api-v1", "product-api-v2"]);
  assert.equal(await realpath(f.logs), f.target);
});

test("세션을 읽는 도중 공유 링크가 사라지면 원본과 통합 지표를 쓰지 않는다", async (t) => {
  const f = await sharedFixture(t);
  const scope = { repository: f.repository, worklogs: f.target };
  await assert.rejects(collectLocked(f.central, [scope], f.sessions, {
    workspace: f.root,
    capture() { renameSync(f.logs, join(f.root, "detached")); },
  }), /링크가 변경/u);
  assert.equal(await readFile(join(f.target, "feature__example.md"), "utf8"), body);
  await assert.rejects(readFile(f.metric), { code: "ENOENT" });
});

test("외부 저장소의 기록 링크는 명시한 Git 원본과 대조한 뒤에만 집계한다", async (t) => {
  const f = await integrationFixture(t);
  const repo = join(f.root, "nested/alerts");
  execFileSync("git", ["init", "-q", "-b", branch, repo]);
  const target = join(repo, ".agents/plugins/blacktokki-agent-plugin/data/worklogs/alerts");
  await writeFile(join(repo, ".gitignore"), `/${dataRoot}/worklogs/\n`);
  await mkdir(target, { recursive: true });
  const path = join(target, "feature__example.md");
  await writeFile(path, body);
  const alias = join(f.central, "alerts");
  await symlink(target, alias, "junction");
  await assert.rejects(collectWorklogs(f.root, f.sessions, f.root), /--repo/u);
  assert.equal(await readFile(path, "utf8"), body);
  const cli = fileURLToPath(new URL("../worklog.mjs", import.meta.url));
  const result = JSON.parse(execFileSync(process.execPath,
    [cli, "metadata", f.root, f.sessions, "--workspace", f.root, "--repo", repo], { encoding: "utf8" }));
  assert.equal(result.files, 2);
  assert.match(await readFile(path, "utf8"), /worklog_metrics/u);
  await rm(alias);
  await symlink(f.logs, alias, "junction");
  const before = await readFile(f.path);
  await assert.rejects(collectWorklogs(f.root, f.sessions, f.root, [repo]), /실제 디렉터리/u);
  await assert.rejects(collectMetadata(repo, f.sessions, alias), /실제 디렉터리/u);
  assert.deepEqual(await readFile(f.path), before);
});

test("한 작업이 두 원본에 걸쳐도 지정한 원본의 YAML과 브랜치 JSON만 갱신한다", async (t) => {
  const f = await integrationFixture(t);
  const rows = turn("shared", "2026-01-01T00:00:00Z", "2026-01-01T00:00:10Z", "공통", [
    { type: "input_file", data: "attachment" }, { type: "text_attachment", text: "첨부 본문" },
  ]);
  rows.splice(2, 0, ...repositoryEvidence(f, ["product-api-v2", "product-api-v1"]));
  await session(f, "shared-session", rows, "vscode", null, f.root);
  const summary = await collectWorklogs(f.repository, f.sessions, f.root);
  assert.equal(summary.files, 1);
  const content = await readFile(f.path, "utf8");
  assert.match(dateBlock(content, "2026-01-01"), /sessions: 1\n      input_messages: 1\n      input_message_bytes: 6\n      agent_questions: 0\n      file_attachments: 1/u);
  assert.doesNotMatch(content, /text_attachments:|shared-session|turn_id|message_id/u);
  assert.equal(content.slice(content.indexOf("# Worklog:")), body);
  assert.deepEqual(await readdir(f.metrics), ["feature__example.json"]);
  const { worklog_metrics: metrics } = JSON.parse(await readFile(f.metric, "utf8"));
  assert.equal(metrics.timezone, "Asia/Seoul");
  assert.deepEqual(metrics.dates["2026-01-01"], {
    sessions: 1, input_messages: 1, input_message_bytes: 6, agent_questions: 0, file_attachments: 1,
    total_work_time_ms: 10000, concurrent_work_time_ms: 0, data_completeness: true,
  });
  assert.equal(metrics.workspace_totals, undefined);
  assert.doesNotMatch(JSON.stringify(metrics), /shared-session|turn_id|message_id|공통|첨부 본문/u);
});

test("main은 main.json 한 개를 쓰고 새 브랜치와 겹친 날은 원본 시간을 한 번만 저장한다", async (t) => {
  const f = await integrationFixture(t);
  const dir = f.metrics, main = join(f.logs, "main.md");
  await rm(f.path);
  await writeFile(main, body.replace(branch, "main"));
  await session(f, "main", turn("first", "2026-01-01T00:00:00Z", "2026-01-01T00:00:10Z", "기본"), "vscode", "main");
  await collectWorklogs(f.repository, f.sessions, f.root);
  assert.deepEqual(await readdir(dir), ["main.json"]);
  const first = await readFile(main, "utf8");
  assert.match(first, /total_work_time_ms: 10000/u);
  const readMain = async () => JSON.parse(await readFile(join(dir, "main.json"), "utf8")).worklog_metrics;
  const metrics = await readMain();
  assert.equal(metrics.dates["2026-01-01"].total_work_time_ms, 10000);
  assert.equal(metrics.dates["2026-01-02"].sessions, null);
  await writeFile(f.path, body);
  await session(f, "feature", turn("second", "2026-01-01T00:00:05Z", "2026-01-01T00:00:15Z", "다른 작업"));
  await collectWorklogs(f.repository, f.sessions, f.root);
  assert.deepEqual((await readdir(dir)).sort(), ["feature__example.json", "main.json"]);
  assert.deepEqual(await readMain(), metrics);
  assert.equal(await readFile(main, "utf8"), first);
  const feature = JSON.parse(await readFile(f.metric, "utf8")).worklog_metrics;
  assert.equal(feature.dates["2026-01-01"].total_work_time_ms, 10000);
  assert.deepEqual(feature.workspace_totals, {
    "2026-01-01": { task_count: 2, sessions: 2, input_messages: 2, input_message_bytes: 19, agent_questions: 0, total_work_time_ms: 15000, concurrent_work_time_ms: 5000, data_completeness: true },
  });
});

test("세션 자료가 없어도 확정한 날짜를 YAML과 브랜치 JSON 사이에서 복구한다", async (t) => {
  const f = await fixture(t);
  const json = join(f.root, dataRoot, "metric", "feature__example.json");
  await session(f, "past", turn("first", "2026-01-01T00:00:00Z", "2026-01-01T00:00:10Z", "작업"));
  const { content } = await collect(f);
  const before = await readFile(json);
  await rm(join(f.sessions, "sessions", "past.jsonl"));
  await rm(json);
  await collect(f);
  assert.deepEqual(await readFile(json), before);
  await writeFile(f.path, body);
  assert.equal((await collect(f)).content, content);
  assert.deepEqual(await readFile(json), before);
});

test("과거 확정일의 YAML, 브랜치와 작업공간 합계는 기존 값을 유지하고 질문 수만 소급한다", async (t) => {
  const f = await integrationFixture(t);
  const date = "2026-01-01", stamp = date + "T00:00:00Z";
  const run = () => collectWorklogs(f.repository, f.sessions, f.root);
  const paths = [f.path, join(f.logs, "main.md"), f.metric, join(f.metrics, "main.json")];
  const read = () => Promise.all(paths.map(path => readFile(path, "utf8")));
  await writeFile(paths[1], body.replace(branch, "main"));
  for (const name of [branch, "main"]) {
    const rows = turn(name, stamp, date + "T00:00:03Z", "작업");
    rows.splice(2, 0, ask(stamp, name, name === branch ? 2 : 1));
    await session(f, name.replace("/", "-"), rows, "vscode", name);
  }
  await run();
  const originals = await read();
  for (const [i, text] of originals.entries()) {
    // 확정일을 원천과 다르게 만들어 전부 다시 계산하면 실패하도록 한다.
    await writeFile(paths[i], text.replace(/^ +"?agent_questions"?: \d+,?\n/gmu, "")
      .replace(/(input_message_bytes"?: )\d+/gu, (_, key) => key + "90"));
  }
  await run();
  const updated = await read();
  assert.match(updated[0], /input_message_bytes: 90\s+agent_questions: 2/u);
  assert.match(updated[1], /input_message_bytes: 90\s+agent_questions: 1/u);
  const metrics = JSON.parse(updated[2]).worklog_metrics;
  for (const row of [metrics.dates[date], metrics.workspace_totals[date]]) {
    const keys = Object.keys(row);
    assert.equal(keys[keys.indexOf("input_message_bytes") + 1], "agent_questions");
  }
  assert.equal(metrics.dates[date].agent_questions, 2);
  assert.equal(metrics.workspace_totals[date].agent_questions, 3);
  assert.equal(metrics.workspace_totals[date].input_message_bytes, 90);
  assert.equal(JSON.parse(updated[3]).worklog_metrics.dates[date].agent_questions, 1);
  await rm(join(f.sessions, "sessions"), { recursive: true });
  await run();
  assert.deepEqual(await read(), updated);
});

test("다른 원본에서 같은 브랜치 이름을 사용해도 해당 세션을 합산하지 않는다", async (t) => {
  const f = await integrationFixture(t);
  await session(f, "server-session", turn("server-turn", "2026-01-01T00:00:00Z", "2026-01-01T00:00:10Z", "서버"));
  await session(f, "legacy-session", turn("legacy-turn", "2026-01-01T00:00:05Z", "2026-01-01T00:00:15Z", "호환"), "vscode", branch, join(f.root, "product-api-v1"));
  await collectWorklogs(f.repository, f.sessions, f.root);
  const block = dateBlock(await readFile(f.path, "utf8"), "2026-01-01");
  assert.match(block, /sessions: 1\s+input_messages: 1/u);
  assert.match(block, /total_work_time_ms: 10000\s+concurrent_work_time_ms: 0/u);
});

test("업무 세 개의 90분을 전체 50분·동시 30분으로 계산하고 브랜치별 시간은 유지한다", async (t) => {
  const f = await integrationFixture(t);
  const stamp = (minute) => new Date(Date.UTC(2026, 0, 1, 1, minute)).toISOString();
  for (const [i, name] of ["example", "second", "third"].entries()) {
    const path = join(f.logs, "feature__" + name + ".md");
    await writeFile(path, body.replace(branch, "feature/" + name));
    await session(f, name, turn(name, stamp(10 * i), stamp(10 * i + 30), "활동"), "vscode", "feature/" + name);
  }
  await collectWorklogs(f.repository, f.sessions, f.root);
  const path = f.metric;
  const daily = JSON.parse(await readFile(path, "utf8")).worklog_metrics.workspace_totals;
  assert.deepEqual(daily["2026-01-01"], {
    task_count: 3, sessions: 3, input_messages: 3, input_message_bytes: 18, agent_questions: 0, total_work_time_ms: 3000000, concurrent_work_time_ms: 1800000, data_completeness: true,
  });
  assert.doesNotMatch(JSON.stringify(daily), /example|third|session_id|활동|turn_id/u);
  assert.match(await readFile(f.path, "utf8"), /total_work_time_ms: 1800000\s+concurrent_work_time_ms: 0/u);
  const before = await readFile(path);
  await rm(join(f.sessions, "sessions", "third.jsonl"));
  await collectWorklogs(f.repository, f.sessions, f.root);
  assert.deepEqual(await readFile(path), before);
});

test("다른 브랜치의 진행 중 실행은 잠정 집계하고 이후 종료를 확인하면 전체 시간도 복구한다", async (t) => {
  const f = await integrationFixture(t);
  await writeFile(join(f.logs, "second.md"), body.replace(branch, "second"));
  const rows = turn("first", "2026-01-01T00:00:00Z", null, "실행");
  rows.push(row("response_item", "2026-01-01T00:00:06Z", { type: "message", role: "assistant" }));
  await session(f, "first", rows);
  await session(f, "second", turn("second", "2026-01-01T00:00:04Z", "2026-01-01T00:00:09Z", "확정"), "vscode", "second");
  const time = async () => {
    await collectWorklogs(f.repository, f.sessions, f.root);
    const daily = JSON.parse(await readFile(f.metric, "utf8"));
    const value = daily.worklog_metrics.workspace_totals["2026-01-01"];
    return [value.total_work_time_ms, value.concurrent_work_time_ms, value.data_completeness];
  };
  assert.deepEqual(await time(), [9000, 2000, false]);
  rows.push(row("event_msg", "2026-01-01T00:00:11Z", { type: "task_complete", turn_id: "first" }));
  await session(f, "first", rows);
  assert.deepEqual(await time(), [11000, 5000, true]);
});

test("같은 세션에서 두 브랜치의 실행이 겹쳐도 동시 실행으로 세지 않는다", async (t) => {
  const f = await integrationFixture(t);
  const secondPath = join(f.logs, "second.md");
  await writeFile(secondPath, body.replace(branch, "second"));
  const rows = turn("first", "2026-01-01T00:00:00Z", "2026-01-01T00:00:10Z", "공통");
  rows.splice(2, 0, ...repositoryEvidence(f, ["product-api-v2"]));
  const more = turn("more", "2026-01-01T00:00:04Z", "2026-01-01T00:00:07Z", "다른 업무");
  const proof = repositoryEvidence(f, ["product-api-v2"], "2026-01-01T00:00:05Z")[0];
  proof.payload.item.aggregatedOutput = "second";
  more.splice(2, 0, proof);
  await session(f, "only", [...rows, ...more], "vscode", null, f.root);
  await collectWorklogs(f.repository, f.sessions, f.root);
  const value = JSON.parse(await readFile(f.metric, "utf8")).worklog_metrics.workspace_totals["2026-01-01"];
  assert.equal(value.total_work_time_ms, 10000);
  assert.equal(value.concurrent_work_time_ms, 0);
  assert.equal(value.data_completeness, true);
});

test("마지막 실행 근거까지 잠정 반영한 뒤 종료되면 Markdown의 과거 부분 자료를 복원한다", async (t) => {
  const f = await integrationFixture(t);
  const first = turn("first", "2026-01-01T00:00:00Z", "2026-01-01T00:00:10Z", "작업");
  first.splice(2, 0, ...repositoryEvidence(f, ["product-api-v2", "product-api-v1"]));
  await session(f, "first", first, "vscode", null, f.root);
  const rows = turn("second", "2026-01-01T00:00:02Z", null, "병행");
  rows.push(...repositoryEvidence(f, ["product-api-v2", "product-api-v1"], "2026-01-01T00:00:05Z"),
    row("event_msg", "2026-01-01T00:00:50Z", { type: "token_count" }));
  await session(f, "second", rows, "vscode", null, f.root);
  await collectWorklogs(f.repository, f.sessions, f.root);
  const partial = dateBlock(await readFile(f.path, "utf8"), "2026-01-01");
  assert.match(partial, /total_work_time_ms: 10000\s+concurrent_work_time_ms: 3000\s+data_completeness: false/u);
  rows.push(row("event_msg", "2026-01-01T00:00:12Z", { type: "task_complete", turn_id: "second" }));
  await session(f, "second", rows, "vscode", null, f.root);
  await session(f, "later", turn("later", "2026-01-02T00:00:01Z", "2026-01-02T00:00:02Z", "추가"));
  await collectWorklogs(f.repository, f.sessions, f.root);
  const restored = await readFile(f.path, "utf8");
  assert.match(dateBlock(restored, "2026-01-01"), /total_work_time_ms: 12000\s+concurrent_work_time_ms: 8000\s+data_completeness: true/u);
  assert.match(dateBlock(restored, "2026-01-02"), /sessions: 1/u);
});

test("저장소 폴더 밖의 문서와 대응하는 기록이 없는 JSON은 읽거나 수정하지 않는다", async (t) => {
  const f = await integrationFixture(t);
  await mkdir(f.metrics);
  await writeFile(join(f.metrics, "old.json"), "preserve");
  await writeFile(join(f.central, "notes.md"), "preserve");
  assert.equal((await collectWorklogs(f.repository, f.sessions, f.root)).files, 1);
  assert.equal(await readFile(join(f.metrics, "old.json"), "utf8"), "preserve");
  assert.equal(await readFile(join(f.central, "notes.md"), "utf8"), "preserve");
});

test("사라진 작업공간을 폴더명만으로 현재 원본과 동일시하지 않는다", async (t) => {
  const f = await integrationFixture(t);
  const old = join(f.root, "former", "product-api-v2");
  await session(f, "old", turn("old", "2026-01-01T00:00:00Z", "2026-01-01T00:00:10Z", "과거"), "vscode", branch, old);
  await collectWorklogs(f.repository, f.sessions, f.root);
  assert.match(dateBlock(await readFile(f.path, "utf8"), "2026-01-01"), /sessions: null/u);
});

test("브랜치 JSON의 링크와 잘못된 시간값을 거부하고 기존 MD를 보존한다", async (t) => {
  const f = await integrationFixture(t);
  await mkdir(f.metrics);
  const path = f.metric;
  const run = () => collectWorklogs(f.repository, f.sessions, f.root);
  await fileLink(f.path, path);
  await assert.rejects(run(), /실제 파일/u);
  await rm(path);
  const values = { task_count: 2, total_work_time_ms: 100, concurrent_work_time_ms: 200, data_completeness: true };
  await writeFile(path, JSON.stringify({ worklog_metrics: { timezone: "Asia/Seoul", dates: {}, repository_time: { "2026-01-01": values } } }));
  await assert.rejects(run(), /일별 시간 값/u);
  assert.equal(await readFile(f.path, "utf8"), body);
});

test("브랜치 JSON의 잘못된 시간과 수집 중 바뀐 JSON을 감지하면 YAML을 쓰지 않는다", async (t) => {
  const f = await fixture(t);
  const path = join(f.root, dataRoot, "metric", "feature__example.json");
  await session(f, "past", turn("first", "2026-01-01T00:00:00Z", "2026-01-01T00:00:10Z", "작업"));
  await collectMetadata(f.repository, f.sessions, f.worklogs);
  const source = await readFile(path, "utf8");
  const invalid = JSON.parse(source);
  invalid.worklog_metrics.dates["2026-01-01"].concurrent_work_time_ms = 11000;
  await writeFile(f.path, body);
  await writeFile(path, JSON.stringify(invalid));
  await assert.rejects(collectMetadata(f.repository, f.sessions, f.worklogs), /브랜치 지표 값/u);
  assert.equal(await readFile(f.path, "utf8"), body);
  await writeFile(path, source);
  await assert.rejects(collectMetadata(f.repository, f.sessions, f.worklogs, {
    capture() { writeFileSync(path, source + "\n"); },
  }), /갱신 중 변경/u);
  assert.equal(await readFile(f.path, "utf8"), body);
  assert.equal(await readFile(path, "utf8"), source + "\n");
});

test("잠금 대기 중 추가된 저장소를 다시 읽어 통합 지표에서 누락하지 않는다", async (t) => {
  const f = await integrationFixture(t);
  let pending;
  await withWorklogLock(f.central, async () => {
    pending = collectWorklogs(f.repository, f.sessions, f.root);
    const second = join(f.central, "product-api-v1");
    await mkdir(second);
    await writeFile(join(second, "feature__example.md"), body);
  });
  assert.equal((await pending).files, 2);
  const metrics = JSON.parse(await readFile(f.metric, "utf8")).worklog_metrics;
  assert.deepEqual(metrics.repositories["2026-01-01"], ["product-api-v1", "product-api-v2"]);
});

test("대기 중 새 링크에 별도 잠금이 필요해지면 쓰기 전에 중단하고 재실행할 수 있다", async (t) => {
  const f = await integrationFixture(t);
  const second = join(f.root, "product-api-v1");
  const target = join(second, dataRoot, "worklogs/product-api-v1");
  await mkdir(target, { recursive: true });
  await writeFile(join(second, ".gitignore"), `/${dataRoot}/worklogs/\n`);
  await writeFile(join(target, "feature__example.md"), body);
  const run = () => collectWorklogs(f.repository, f.sessions, f.root);
  let pending;
  await withWorklogLock(f.central, async () => {
    pending = run();
    await symlink(target, join(f.central, "product-api-v1"), "junction");
  });
  await assert.rejects(pending, /잠금/u);
  assert.equal(await readFile(f.path, "utf8"), body);
  assert.equal(await readFile(join(target, "feature__example.md"), "utf8"), body);
  await assert.rejects(readFile(f.metric), { code: "ENOENT" });
  assert.equal((await run()).files, 2);
});

test("잠금 대기 중 원본 링크가 빠지면 이전 통합 결과를 그대로 둔다", async (t) => {
  const f = await sharedFixture(t);
  const second = join(f.central, "product-api-v1");
  await mkdir(second);
  await writeFile(join(second, "feature__example.md"), body);
  const run = () => collectWorklogs(f.repository, f.sessions, f.root);
  assert.equal((await run()).files, 2);
  const before = await readFile(f.metric);
  let pending;
  await withWorklogLock(f.central, async () => {
    pending = run();
    await rename(f.logs, join(f.root, "detached"));
  });
  await assert.rejects(pending, /잠금/u);
  assert.deepEqual(await readFile(f.metric), before);
});

test("두 갱신이 겹쳐도 잠금 안에서 순서대로 읽고 실패 시 잠금을 해제한다", async (t) => {
  const f = await integrationFixture(t);
  const path = join(f.sessions, "sessions", "invalid.jsonl");
  const run = () => collectWorklogs(f.repository, f.sessions, f.root);
  await writeFile(path, Buffer.from([0xff]));
  await assert.rejects(run(), /세션 읽기 실패/u);
  await rm(path);
  await session(f, "one", turn("one", "2026-01-01T00:00:00Z", "2026-01-01T00:00:03Z", "한 건"));
  const results = await Promise.all([run(), run()]);
  assert.equal(results.length, 2);
  assert.match(dateBlock(await readFile(f.path, "utf8"), "2026-01-01"), /sessions: 1/u);
});

test("SQLite 미종료 실행은 마지막 작업 항목까지만 세고 뒤의 사용자 입력은 제외한다", sqliteTestOptions, async (t) => {
  const f = await fixture(t);
  database(join(f.sessions, "state_1.sqlite"), (db) => {
    db.exec("CREATE TABLE threads(id,cwd,source,git_branch)");
    db.prepare("INSERT INTO threads VALUES(?,?,?,?)").run("single", f.repository, "vscode", branch);
  });
  database(join(f.sessions, "thread_history_1.sqlite"), (db) => {
    db.exec("CREATE TABLE thread_turns(thread_id,turn_id,rollout_ordinal,status,started_at,completed_at)");
    db.prepare("INSERT INTO thread_turns VALUES(?,?,?,?,?,?)").run("single", "open", 1n, "inProgress", 1767225600000n, null);
    db.exec("CREATE TABLE thread_items(thread_id,turn_id,rollout_ordinal,item_json,created_at_ms)");
    const insert = db.prepare("INSERT INTO thread_items VALUES(?,?,?,?,?)");
    insert.run("single", "open", 1n, JSON.stringify({ type: "agentMessage" }), 1767225605000n);
    insert.run("single", "open", 2n, JSON.stringify({ type: "userMessage", content: [{ type: "text", text: "후속" }] }), 1767225630000n);
  });
  const { content } = await collect(f);
  assert.match(dateBlock(content, "2026-01-01"), /total_work_time_ms: 5000\s+concurrent_work_time_ms: 0\s+data_completeness: false/u);
});

test("자정을 넘긴 미종료 실행에서 질문 이후의 대기 시간은 제외한다", async (t) => {
  const f = await fixture(t);
  const rows = turn("waiting", "2026-01-01T14:59:58Z", null, "질문");
  rows.push(row("response_item", "2026-01-01T15:00:02Z", { type: "function_call", call_id: "ask", name: "request_user_input" }),
    row("response_item", "2026-01-01T15:01:00Z", { type: "message", role: "assistant" }));
  await session(f, "open", rows);
  const { content } = await collect(f);
  for (const day of ["2026-01-01", "2026-01-02"]) {
    assert.match(dateBlock(content, day), /total_work_time_ms: 2000\s+concurrent_work_time_ms: 0\s+data_completeness: false/u);
  }
});

test("과거 부분 자료는 다른 입력이 사라지면 시간이 늘어도 기존 지표를 덮어쓰지 않는다", async (t) => {
  const f = await integrationFixture(t);
  const rows = turn("one", "2026-01-01T00:00:00Z", null, "부분 자료");
  rows.push(...repositoryEvidence(f, ["product-api-v1", "product-api-v2"]));
  await session(f, "one", rows, "vscode", null, f.root);
  await session(f, "two", turn("two", "2026-01-01T00:00:02Z", "2026-01-01T00:00:04Z", "추가"));
  await collectWorklogs(f.repository, f.sessions, f.root);
  const paths = [f.path];
  const read = () => Promise.all(paths.map((path) => readFile(path)));
  const before = await read();
  await rm(join(f.sessions, "sessions", "two.jsonl"));
  rows.push(row("event_msg", "2026-01-01T00:00:30Z", { type: "task_complete", turn_id: "one" }));
  await session(f, "one", rows, "vscode", null, f.root);
  await collectWorklogs(f.repository, f.sessions, f.root);
  assert.deepEqual(await read(), before);
});

test("작업 위치가 프로젝트 루트와 도구 폴더 중 어디든 브랜치 기록 하나만 사용한다", async (t) => {
  for (const scope of ["root", "tools"]) {
    const f = await integrationFixture(t);
    const rows = turn(scope, "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "단독");
    if (scope === "tools") rows.splice(2, 0, row("event_msg", "2026-01-01T00:00:01Z", { type: "item_completed", item: {
      type: "CommandExecution", cwd: f.plugin, command: "node --version", aggregatedOutput: "v20", exitCode: 0,
    } }));
    await session(f, "single", rows);
    const summary = await collectWorklogs(f.repository, f.sessions, f.root);
    assert.equal(summary.files, 1);
    assert.match(dateBlock(await readFile(f.path, "utf8"), "2026-01-01"), /sessions: 1/u);
    assert.deepEqual(await readdir(f.metrics), ["feature__example.json"]);
  }
});

test("제품과 도구 작업은 같은 브랜치에 한 번씩 들어간다", async (t) => {
  const f = await integrationFixture(t);
  const common = turn("mixed", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "공통");
  common.splice(2, 0, row("event_msg", "2026-01-01T00:00:01Z", { type: "item_completed", item: {
    type: "FileChange", status: "completed", changes: [{ path: join(f.plugin, "scripts", "example.mjs"), kind: { type: "update" } }],
  } }));
  await session(f, "mixed", common);
  await session(f, "product", turn("product", "2026-01-01T00:00:05Z", "2026-01-01T00:00:10Z", "제품"));
  await collectWorklogs(f.repository, f.sessions, f.root);
  const value = dateBlock(await readFile(f.path, "utf8"), "2026-01-01");
  assert.match(value, /sessions: 2\s+input_messages: 2/u);
  assert.match(value, /total_work_time_ms: 10000\s+concurrent_work_time_ms: 0/u);
  assert.deepEqual(await readdir(f.metrics), ["feature__example.json"]);
});

test("미완성 일별 시간 재검증 중 원천이 손상되면 기존 값을 유지한다", async (t) => {
  const f = await integrationFixture(t);
  await writeFile(join(f.logs, "other.md"), body.replace(branch, "other"));
  await mkdir(f.metrics);
  const values = { task_count: 2, total_work_time_ms: 100, concurrent_work_time_ms: 20, data_completeness: false };
  await writeFile(f.metric, JSON.stringify({ worklog_metrics: { timezone: "Asia/Seoul", dates: {}, repository_time: { "2026-01-01": values } } }));
  const before = await readFile(f.metric);
  await writeFile(join(f.sessions, "sessions", "broken.jsonl"), Buffer.from([0xff]));
  await assert.rejects(collectWorklogs(f.repository, f.sessions, f.root), /세션 읽기 실패/u);
  assert.deepEqual(await readFile(f.metric), before);
  await rm(join(f.sessions, "sessions", "broken.jsonl"));
  await collectWorklogs(f.repository, f.sessions, f.root);
  const totals = JSON.parse(await readFile(f.metric, "utf8")).worklog_metrics.workspace_totals;
  assert.deepEqual(totals["2026-01-01"], {
    ...values, sessions: null, input_messages: null, input_message_bytes: null, agent_questions: null,
  });
});

test("브랜치 JSON 손상·링크는 모든 MD와 외부 파일을 보존하며 거부한다", async (t) => {
  for (const boundary of ["json", "directory", "file", "second"]) {
    const f = await integrationFixture(t);
    const before = await Promise.all([readFile(f.path)]);
    const outside = join(f.root, "outside");
    await mkdir(outside);
    await writeFile(join(outside, "metric.json"), "preserve\n");
    if (boundary === "directory") await symlink(outside, f.metrics, "junction");
    else if (boundary === "second") {
      await writeFile(join(f.logs, "second.md"), body.replace(branch, "second"));
      await mkdir(f.metrics);
      await fileLink(join(outside, "metric.json"), join(f.metrics, "second.json"));
    } else {
      await mkdir(f.metrics);
      if (boundary === "file") await fileLink(join(outside, "metric.json"), f.metric);
      else await writeFile(f.metric, "invalid json");
    }
    await assert.rejects(collectWorklogs(f.repository, f.sessions, f.root), /실제|JSON/u);
    const after = await Promise.all([readFile(f.path)]);
    assert.deepEqual(after, before);
    assert.equal(await readFile(join(outside, "metric.json"), "utf8"), "preserve\n");
  }
});

test("새 브랜치를 추가해도 원천이 없으면 MD의 과거 값으로 전체 시간을 추정하지 않는다", async (t) => {
  const f = await integrationFixture(t);
  await session(f, "past", turn("past", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "과거"));
  await collectWorklogs(f.repository, f.sessions, f.root);
  const md = await readFile(f.path);
  await writeFile(join(f.logs, "other.md"), body.replace(branch, "other"));
  await rm(join(f.sessions, "sessions", "past.jsonl"));
  await collectWorklogs(f.repository, f.sessions, f.root);
  assert.equal(JSON.parse(await readFile(f.metric, "utf8")).worklog_metrics.workspace_totals, undefined);
  assert.deepEqual(await readFile(f.path), md);
});

test("오늘의 지표는 새 활동을 반영하고 입력 읽기 실패에서는 모든 기록을 보존한다", async (t) => {
  const f = await integrationFixture(t);
  const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  const start = new Date(`${today}T00:00:00+09:00`).toISOString(), end = new Date(`${today}T00:00:10+09:00`).toISOString();
  await writeFile(f.path, body.replaceAll("2026-01-01", today));
  const rows = turn("today", start, end, "오늘");
  rows.splice(2, 0, ...repositoryEvidence(f, ["product-api-v2", "product-api-v1"], start));
  await session(f, "today", rows, "vscode", null, f.root);
  await collectWorklogs(f.repository, f.sessions, f.root);
  await session(f, "today-extra", turn("today-extra", start, end, "추가"));
  await collectWorklogs(f.repository, f.sessions, f.root);
  const current = dateBlock(await readFile(f.path, "utf8"), today);
  assert.match(current, /sessions: 2\s+input_messages: 2/u);
  assert.match(current, /total_work_time_ms: 10000\s+concurrent_work_time_ms: 10000/u);
  const saved = JSON.parse(await readFile(f.metric, "utf8")).worklog_metrics.dates[today];
  assert.equal(saved.sessions, 2);
  assert.equal(saved.concurrent_work_time_ms, 10000);
  const paths = [f.path, f.metric], before = await Promise.all(paths.map((path) => readFile(path)));
  await writeFile(join(f.sessions, "sessions", "invalid.jsonl"), Buffer.from([0xff]));
  await assert.rejects(collectWorklogs(f.repository, f.sessions, f.root), /세션 읽기 실패/u);
  assert.deepEqual(await Promise.all(paths.map((path) => readFile(path))), before);
});

test("여러 브랜치에 확인한 실행 구간이 없으면 브랜치 지표만 저장한다", async (t) => {
  const f = await integrationFixture(t);
  const path = join(f.logs, "feature__compatibility.md");
  await writeFile(path, body.replaceAll(branch, "feature/compatibility"));
  await collectWorklogs(f.repository, f.sessions, f.root);
  assert.deepEqual((await readdir(f.metrics)).sort(), ["feature__compatibility.json", "feature__example.json"]);
  assert.equal(JSON.parse(await readFile(f.metric, "utf8")).worklog_metrics.workspace_totals, undefined);
});

test("파일명과 브랜치가 일치하지 않으면 기존 문서를 보존한다", async (t) => {
  const f = await integrationFixture(t);
  await writeFile(join(f.logs, "mismatch.md"), body.replaceAll(branch, "feature__example"));
  const before = await readFile(f.path);
  await assert.rejects(collectWorklogs(f.repository, f.sessions, f.root), /파일명과 브랜치/u);
  assert.deepEqual(await readFile(f.path), before);
});

test("과거와 같은 세션·입력 개수라도 원천 시간이 줄었으면 일별 시간은 부분 자료다", async (t) => {
  const f = await integrationFixture(t);
  const activity = (end) => {
    const rows = turn("historical", "2026-01-01T00:00:00Z", end, "과거");
    rows.splice(2, 0, ...repositoryEvidence(f, ["product-api-v2", "product-api-v1"]));
    return rows;
  };
  await session(f, "historical", activity("2026-01-01T00:00:10Z"), "vscode", null, f.root);
  await collectWorklogs(f.repository, f.sessions, f.root);
  const before = await readFile(f.path);
  await writeFile(join(f.logs, "other.md"), body.replace(branch, "other"));
  await session(f, "other", turn("other", "2026-01-01T00:00:00Z", "2026-01-01T00:00:01Z", "새로운 일"), "vscode", "other");
  await session(f, "historical", activity("2026-01-01T00:00:05Z"), "vscode", null, f.root);
  await collectWorklogs(f.repository, f.sessions, f.root);
  const values = JSON.parse(await readFile(f.metric, "utf8")).worklog_metrics.workspace_totals["2026-01-01"];
  assert.equal(values.task_count, 2);
  assert.equal(values.total_work_time_ms, 5000);
  assert.equal(values.data_completeness, false);
  assert.deepEqual(await readFile(f.path), before);
});

function turn(id, start, end, text, attachments = []) {
  return [
    row("event_msg", start, { type: "task_started", turn_id: id }),
    row("response_item", start, { type: "message", id: `message-${id}`, role: "user",
      content: [{ type: "input_text", text }, ...attachments] }),
    ...(end ? [row("event_msg", end, { type: "task_complete", turn_id: id })] : []),
  ];
}
async function session(f, name, rows, source = "vscode", gitBranch = branch, cwd = f.repository) {
  const meta = { type: "session_meta", payload: { id: name, cwd, source,
    ...(gitBranch ? { git: { branch: gitBranch } } : {}) } };
  await writeFile(join(f.sessions, "sessions", `${name}.jsonl`), [meta, ...rows].map(JSON.stringify).join("\n"));
}
async function collect(f) {
  const result = spawnSync(process.execPath, [metadata, "--repository", f.repository, "--worklogs", f.worklogs, "--session-root", f.sessions], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return { summary: JSON.parse(result.stdout), content: await readFile(f.path, "utf8") };
}
function dateBlock(content, date) {
  return content.split(`    "${date}":\n`)[1].split(/\n    "|\n---/u)[0];
}

function metadataValue(source, ...args) {
  const setup = `import * as m from ${JSON.stringify(pathToFileURL(metadata).href)};\nimport {readFileSync,writeFileSync} from 'node:fs';\nimport {resolve,dirname,join} from 'node:path';\nconst args=process.argv;\n`;
  return JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", setup + source, "worklog-metadata-test-eval", ...args], { encoding: "utf8" }));
}

function database(path, body) {
  const connection = new DatabaseSync(path);
  try { body(connection); } finally { connection.close(); }
}

function git(repository, args, date) {
  return execFileSync("git", ["-C", repository, ...args], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    ...(date ? { env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } } : {}),
  });
}

function checkoutFixture(f) {
  git(f.repository, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "--allow-empty", "-m", "fixture"], "2025-12-31T23:59:50Z");
  git(f.repository, ["switch", "-c", branch], "2026-01-01T00:00:00Z");
  git(f.repository, ["switch", "main"], "2026-01-01T00:00:20Z");
}

function activity(id, start, end, cwd) {
  const rows = turn(id, start, end, "작업");
  rows.splice(2, 0, row("event_msg", start, { type: "item_completed", item: {
    type: "CommandExecution", command: "pwd", cwd, exitCode: 0, aggregatedOutput: cwd,
  } }));
  return rows;
}

test("텍스트 첨부만 있는 입력은 본문 0 byte로 유지하고 일반 붙여넣기는 본문에 포함한다", () => {
  const expected = { bytes: 0, file_attachments: 0, known: true };
  for (const type of ["textAttachment", "text_attachment", "input_text_attachment"]) {
    assert.deepEqual(message_metrics([{ type, text: "첨부 본문" }]), expected);
  }
  const text = "로그\n".repeat(500);
  for (const kind of ["user.text_attachment", "user.textAttachment"]) {
    assert.deepEqual(message_metrics([{ type: "input_text", text }], [kind]), expected);
  }
  assert.deepEqual(message_metrics([{ type: "input_text", text }]), { ...expected, bytes: Buffer.byteLength(text) });
});

test("날짜별 지표는 첨부를 본문 byte에서 제외하고 자정·동시 실행·중복 메시지를 처리한다", async (t) => {
  const f = await fixture(t);
  const first = turn("one", "2026-01-01T14:59:50Z", "2026-01-01T15:00:10Z", "요청A", [
    { type: "textAttachment", text: "첨부 본문".repeat(100) }, { type: "input_file", data: "large-file-content" },
  ]);
  first.splice(2, 0, row("event_msg", "2026-01-01T14:59:50Z", { type: "user_message", message: "요청A" }));
  await session(f, "first", first);
  await session(f, "second", turn("two", "2026-01-01T15:00:05Z", "2026-01-01T15:00:15Z", "둘"));
  await session(f, "guardian", turn("excluded", "2026-01-01T15:00:00Z", "2026-01-01T15:00:30Z", "제외"), { subagent: { other: "guardian" } });
  const { content, summary } = await collect(f);
  assert.equal(summary.files, 1);
  assert.deepEqual(summary.data_completeness, { true: 2 });
  assert.match(dateBlock(content, "2026-01-01"), /^      data_completeness: true$/mu);
  assert.doesNotMatch(content, /time_basis:|coverage:/u);
  assert.match(dateBlock(content, "2026-01-01"), /sessions: 1\n      input_messages: 1\n      input_message_bytes: 7/u);
  assert.match(dateBlock(content, "2026-01-01"), /file_attachments: 1/u);
  assert.doesNotMatch(content, /text_attachments:/u);
  assert.match(dateBlock(content, "2026-01-01"), /total_work_time_ms: 10000\n      concurrent_work_time_ms: 0/u);
  assert.match(dateBlock(content, "2026-01-02"), /sessions: 2\n      input_messages: 1\n      input_message_bytes: 3/u);
  assert.match(dateBlock(content, "2026-01-02"), /total_work_time_ms: 15000\n      concurrent_work_time_ms: 5000/u);
  assert.doesNotMatch(dateBlock(content, "2026-01-02"), /attachments:/u);
  assert.match(dateBlock(content, "2026-01-02"), /^      data_completeness: true$/mu);
  assert.equal(validateWorklogContent(content, branch), 2);
  assert.equal(content.slice(content.indexOf(`# Worklog:`)), body);
});

test("세 작업이 겹쳐도 동시작업 구간은 한 번만 세고 맞닿은 구간은 겹침에서 제외한다", async (t) => {
  const f = await fixture(t);
  await session(f, "outer", turn("outer", "2026-01-01T00:00:00Z", "2026-01-01T00:00:10Z", "첫 작업"));
  await session(f, "nested", turn("nested", "2026-01-01T00:00:02Z", "2026-01-01T00:00:08Z", "둘째 작업"));
  await session(f, "triple", turn("triple", "2026-01-01T00:00:04Z", "2026-01-01T00:00:06Z", "셋째 작업"));
  await session(f, "touching", turn("touching", "2026-01-01T00:00:10Z", "2026-01-01T00:00:12Z", "후속 작업"));
  await session(f, "other", turn("other", "2026-01-01T00:00:00Z", "2026-01-01T00:00:12Z", "다른 브랜치"), "vscode", "feature/other");
  const { content } = await collect(f);
  assert.match(dateBlock(content, "2026-01-01"), /total_work_time_ms: 12000\n      concurrent_work_time_ms: 6000/u);
});

test("사용자 응답을 기다리는 동안 다른 작업이 실행되어도 동시작업으로 세지 않는다", async (t) => {
  const f = await fixture(t);
  const rows = turn("waiting", "2026-01-01T00:00:00Z", "2026-01-01T00:00:10Z", "응답 대기");
  rows.splice(2, 0,
    row("response_item", "2026-01-01T00:00:02Z", { type: "function_call", call_id: "ask", name: "request_user_input", arguments: "{}" }),
    row("response_item", "2026-01-01T00:00:08Z", { type: "function_call_output", call_id: "ask", output: "{}" }));
  await session(f, "waiting", rows);
  await session(f, "during-wait", turn("during-wait", "2026-01-01T00:00:03Z", "2026-01-01T00:00:07Z", "다른 작업"));
  const { content } = await collect(f);
  assert.match(dateBlock(content, "2026-01-01"), /total_work_time_ms: 8000\n      concurrent_work_time_ms: 0/u);
});

test("브랜치 귀속은 custom tool의 실제 Git 결과를 사용하고 사용자 본문 언급으로 추정하지 않는다", async (t) => {
  const f = await fixture(t);
  const rows = turn("query", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "feature/other 문구를 확인한다");
  rows.splice(2, 0,
    row("response_item", "2026-01-01T00:00:01Z", { type: "custom_tool_call", call_id: "git-query", input: 'await tools.exec_command({cmd:"git branch --show-current"})' }),
    row("response_item", "2026-01-01T00:00:02Z", { type: "custom_tool_call_output", call_id: "git-query", output: JSON.stringify({ value: { output: `${branch}\n` } }) }));
  const ambiguous = turn("ambiguous", "2026-01-01T00:00:06Z", "2026-01-01T00:00:10Z", "귀속 불명 입력");
  ambiguous.splice(2, 0,
    row("response_item", "2026-01-01T00:00:07Z", { type: "custom_tool_call", call_id: "mixed-query", input: 'await tools.exec_command({cmd:"git status --short --branch"})' }),
    row("response_item", "2026-01-01T00:00:08Z", { type: "custom_tool_call_output", call_id: "mixed-query", output: `## ${branch}\n## feature/other\n` }));
  rows.push(...ambiguous);
  await session(f, "query-session", rows, "vscode", null);
  const { content } = await collect(f);
  assert.match(dateBlock(content, "2026-01-01"), /sessions: 1/u);
  assert.match(dateBlock(content, "2026-01-01"), /input_messages: 1/u);
  assert.match(dateBlock(content, "2026-01-01"), /total_work_time_ms: 5000/u);
  assert.match(dateBlock(content, "2026-01-02"), /sessions: null/u);
});

test("자료가 없는 값은 null이며 기존 frontmatter와 본문을 보존하고 반복 갱신해도 중복하지 않는다", async (t) => {
  const f = await fixture(t);
  await writeFile(f.path, `---\ntitle: preserved\nworklog_metrics:\n  time_basis: execution_union\n  dates:\n    "2026-01-01":\n      coverage: complete\n---\n\n${body}`);
  const first = await collect(f), second = await collect(f);
  assert.equal(first.content, second.content);
  assert.match(first.content, /^---\ntitle: preserved\nworklog_metrics:/u);
  assert.match(dateBlock(first.content, "2026-01-01"), /input_messages: null/u);
  assert.match(dateBlock(first.content, "2026-01-01"), /total_work_time_ms: null\n      concurrent_work_time_ms: null\n      data_completeness: null$/mu);
  assert.deepEqual(first.summary.data_completeness, { null: 2 });
  assert.doesNotMatch(first.content, /time_basis:|coverage:/u);
  assert.doesNotMatch(first.content, /attachments:/u);
  assert.equal(first.content.slice(first.content.indexOf(`# Worklog:`)), body);
});

function storedDateMetrics(date, completeness, count = 1, questions) {
  return [
    `    "${date}":`,
    `      sessions: ${count}`,
    `      input_messages: ${count}`,
    `      input_message_bytes: ${count === null ? null : count * 3}`,
    ...(questions === undefined ? [] : [`      agent_questions: ${questions}`]),
    ...(count === null ? [] : ["      text_attachments: 2", "      file_attachments: 1"]),
    `      total_work_time_ms: ${count === null ? null : count * 1000}`,
    `      concurrent_work_time_ms: ${count === null ? null : 0}`,
    `      data_completeness: ${completeness}`,
  ].join("\n");
}

test("과거 미완성 지표 재검증 중 원천을 읽을 수 없으면 기존 MD 전체를 보존한다", async (t) => {
  t.mock.method(Date, "now", () => Date.UTC(2026, 0, 4));
  const f = await fixture(t);
  const third = body.slice(body.indexOf("## 2026-01-02")).replace("2026-01-02", "2026-01-03");
  const metrics = [storedDateMetrics("2026-01-01", true), storedDateMetrics("2026-01-02", false, 5), storedDateMetrics("2026-01-03", null, null)].join("\n");
  const before = Buffer.from(`---
title: "보존"
custom:
  nested: [a, b]
worklog_metrics:
  timezone: Asia/Seoul
  dates:
${metrics}
owner: local
---

${body}${third}`.replaceAll("\n", "\r\n"));
  await writeFile(f.path, before);
  await writeFile(join(f.sessions, "sessions", "invalid.jsonl"), Buffer.from([0xff]));
  await writeFile(join(f.sessions, "state_1.sqlite"), "not an SQLite database");
  await writeFile(join(f.sessions, "thread_history_1.sqlite"), "not an SQLite database");
  await assert.rejects(collectMetadata(f.repository, f.sessions, f.worklogs), /세션 읽기 실패/u);
  assert.deepEqual(await readFile(f.path), before);
});

test("과거 지표 블록은 보존하고 오늘의 기존 지표는 일반 JSONL 근거로 갱신한다", async (t) => {
  t.mock.method(Date, "now", () => Date.UTC(2026, 0, 2));
  const f = await fixture(t), past = storedDateMetrics("2026-01-01", false, 47);
  const before = `---
title: preserved
worklog_metrics:
  timezone: Asia/Seoul
  dates:
${past}
${storedDateMetrics("2026-01-02", false, 999)}
custom: kept
---

${body}`;
  await writeFile(f.path, before);
  await session(f, "partial", turn("partial", "2026-01-01T00:00:00Z", "2026-01-01T00:00:02Z", "일부"));
  await session(f, "today", turn("today", "2026-01-02T00:00:00Z", "2026-01-02T00:00:02Z", "새 요청"));
  const summary = await collectMetadata(f.repository, f.sessions, f.worklogs);
  const content = await readFile(f.path, "utf8");
  assert.ok(content.includes(storedDateMetrics("2026-01-01", false, 47, null)));
  assert.match(dateBlock(content, "2026-01-02"), /agent_questions: 0/u);
  assert.doesNotMatch(dateBlock(content, "2026-01-02"), /text_attachments:/u);
  assert.match(dateBlock(content, "2026-01-02"), /sessions: 1\n      input_messages: 1\n      input_message_bytes: 10/u);
  assert.match(dateBlock(content, "2026-01-02"), /total_work_time_ms: 2000\n      concurrent_work_time_ms: 0\n      data_completeness: true/u);
  assert.match(content, /title: preserved\ncustom: kept\nworklog_metrics:/u);
  assert.equal(content.slice(content.indexOf("# Worklog:")), body);
  assert.deepEqual(summary.data_completeness, { false: 1, true: 1 });
});

test("과거 지표를 보존해도 어제 확인한 브랜치 근거는 같은 세션의 오늘 작업에 이어진다", async (t) => {
  t.mock.method(Date, "now", () => Date.UTC(2026, 0, 2));
  const f = await fixture(t), past = storedDateMetrics("2026-01-01", true, 47);
  await writeFile(f.path, `---
worklog_metrics:
  timezone: Asia/Seoul
  dates:
${past}
---

${body}`);
  const rows = turn("past-branch", "2026-01-01T00:00:00Z", "2026-01-01T00:00:02Z", "어제");
  rows.splice(2, 0, row("event_msg", "2026-01-01T00:00:01Z", { type: "item_completed", item: {
    type: "CommandExecution", command: "git branch --show-current", cwd: f.repository,
    exitCode: 0, aggregatedOutput: `${branch}
`,
  } }));
  rows.push(...turn("today-without-command", "2026-01-02T00:00:00Z", "2026-01-02T00:00:01Z", "오늘"));
  await session(f, "cross-day", rows, "vscode", "main");
  await collectMetadata(f.repository, f.sessions, f.worklogs);
  const content = await readFile(f.path, "utf8");
  assert.ok(content.includes(storedDateMetrics("2026-01-01", true, 47, null)));
  assert.match(dateBlock(content, "2026-01-02"), /sessions: 1\n      input_messages: 1\n      input_message_bytes: 6/u);
  assert.match(dateBlock(content, "2026-01-02"), /total_work_time_ms: 1000\n      concurrent_work_time_ms: 0\n      data_completeness: true/u);
});

test("미기록 과거 날짜는 일반 JSONL로 처음 집계하고 다음 실행부터 기존 지표를 보존한다", async (t) => {
  t.mock.method(Date, "now", () => Date.UTC(2026, 0, 3));
  const f = await fixture(t);
  await session(f, "first", turn("first", "2026-01-01T00:00:00Z", "2026-01-01T00:00:01Z", "요청"));
  const first = await collectMetadata(f.repository, f.sessions, f.worklogs);
  const before = await readFile(f.path);
  assert.deepEqual(first.data_completeness, { true: 1, null: 1 });
  assert.match(before.toString("utf8"), /sessions: 1\n      input_messages: 1\n      input_message_bytes: 6/u);
  await session(f, "added-later", turn("added-later", "2026-01-01T00:00:02Z", "2026-01-01T00:00:09Z", "후속 요청"));
  const second = await collectMetadata(f.repository, f.sessions, f.worklogs);
  assert.deepEqual(await readFile(f.path), before);
  assert.deepEqual(second.data_completeness, first.data_completeness);
});

test("확인된 두 브랜치 사이의 전환은 같은 날 다른 브랜치의 완전성을 낮추지 않는다", async (t) => {
  const f = await fixture(t);
  await session(f, "known", turn("known", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "확정 작업"));
  const other = "feature/other";
  const otherPath = join(f.worklogs, "feature__other.md");
  await writeFile(otherPath, body.replace(`# Worklog: ${branch}`, `# Worklog: ${other}`));
  await session(f, "other-known", turn("other-known", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "다른 작업"), "vscode", other);
  const rows = turn("switching", "2026-01-01T00:00:10Z", "2026-01-01T00:00:20Z", "브랜치 전환");
  for (const [time, observed] of [["11", other], ["18", "feature/third"]]) {
    rows.splice(2, 0, row("event_msg", `2026-01-01T00:00:${time}Z`, { type: "item_completed", item: {
      type: "CommandExecution", command: "git status --short --branch", cwd: f.repository,
      exitCode: 0, aggregatedOutput: `## ${observed}\n`,
    } }));
  }
  await session(f, "switching", rows, "vscode", null);
  const { content } = await collect(f);
  assert.match(dateBlock(content, "2026-01-01"), /^      data_completeness: true$/mu);
  assert.match(dateBlock(await readFile(otherPath, "utf8"), "2026-01-01"), /^      data_completeness: false$/mu);
});

test("SQLite와 JSONL의 같은 turn은 한 번만 세고 DB의 파일 첨부를 보존한다", sqliteTestOptions, async (t) => {
  const f = await fixture(t);
  await session(f, "db-thread", turn("db-turn", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "DB"), "vscode", null);
  database(join(f.sessions, "state_1.sqlite"), (connection) => {
    connection.exec("create table threads(id,cwd,source,git_branch)");
    connection.prepare("insert into threads values(?,?,?,?)").run("db-thread", f.repository, "vscode", null);
  });
  database(join(f.sessions, "thread_history_1.sqlite"), (connection) => {
    connection.exec("create table thread_turns(thread_id,turn_id,rollout_ordinal,status,started_at,completed_at)");
    connection.prepare("insert into thread_turns values(?,?,?,?,?,?)").run("db-thread", "db-turn", 1, "completed", 1767225600000, 1767225605000);
    connection.exec("create table thread_items(thread_id,turn_id,rollout_ordinal,item_json,created_at_ms)");
    const value = { type: "userMessage", id: "message-db-turn", content: [{ type: "text", text: "DB" }, { type: "localImage", path: "ignored-image" }] };
    connection.prepare("insert into thread_items values(?,?,?,?,?)").run("db-thread", "db-turn", 1, JSON.stringify(value), 1767225600000);
  });
  const change = { type: "fileChange", status: "completed", changes: [{ path: f.path, kind: { type: "update", move_path: null } }] };
  database(join(f.sessions, "thread_history_1.sqlite"), (connection) => {
    connection.prepare("insert into thread_items values(?,?,?,?,?)").run("db-thread", "db-turn", 2, JSON.stringify(change), 1767225604000);
  });
  const { content } = await collect(f);
  const block = dateBlock(content, "2026-01-01");
  assert.match(block, /sessions: 1\n      input_messages: 1\n      input_message_bytes: 2/u);
  assert.match(block, /file_attachments: 1/u);
  assert.match(block, /total_work_time_ms: 5000\n      concurrent_work_time_ms: 0/u);
});

test("명시적인 사용자 응답 대기는 작업시간에서 빼고 해석할 수 없는 입력 byte는 null로 둔다", async (t) => {
  const f = await fixture(t);
  const rows = turn("wait", "2026-01-01T00:00:00Z", "2026-01-01T00:00:10Z", "본문");
  rows.splice(2, 0,
    row("response_item", "2026-01-01T00:00:02Z", { type: "function_call", call_id: "ask", name: "request_user_input", arguments: "{}" }),
    row("response_item", "2026-01-01T00:00:08Z", { type: "function_call_output", call_id: "ask", output: "{}" }),
    row("response_item", "2026-01-01T00:00:09Z", { type: "message", id: "unknown-input", role: "user", content: [{ type: "unknown_attachment" }] }));
  await session(f, "wait-session", rows);
  const { content, summary } = await collect(f);
  assert.match(dateBlock(content, "2026-01-01"), /input_messages: 2\n      input_message_bytes: null/u);
  assert.match(dateBlock(content, "2026-01-01"), /total_work_time_ms: 4000/u);
  assert.match(dateBlock(content, "2026-01-01"), /^      data_completeness: false$/mu);
  assert.deepEqual(summary.data_completeness, { false: 1, null: 1 });
});

test("질문 응답 메시지의 byte에는 질문 본문과 식별자를 넣지 않는다", async (t) => {
  const f = await fixture(t);
  const reply = `<send_user_message_question_reply>${JSON.stringify([{ questionItemId: "question-id", question: "질문 본문".repeat(100), answer: "답" }])}</send_user_message_question_reply>`;
  await session(f, "answer-session", turn("answer", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", reply));
  const { content } = await collect(f);
  assert.match(dateBlock(content, "2026-01-01"), /input_messages: 1\n      input_message_bytes: 3/u);
  assert.match(dateBlock(content, "2026-01-01"), /agent_questions: 1/u);
  assert.match(dateBlock(content, "2026-01-02"), /agent_questions: null/u);
});

test("SQLite의 답변으로 문항을 복원하고 JSONL에 남은 같은 질문과 중복하지 않는다", sqliteTestOptions, async (t) => {
  const f = await fixture(t);
  database(join(f.sessions, "state_1.sqlite"), (db) => {
    db.exec("create table threads(id,cwd,source,git_branch)");
    db.prepare("insert into threads values(?,?,?,?)").run("both", f.repository, "vscode", branch);
  });
  database(join(f.sessions, "thread_history_1.sqlite"), (db) => {
    db.exec("create table thread_turns(thread_id,turn_id,rollout_ordinal,status,started_at,completed_at)");
    db.prepare("insert into thread_turns values(?,?,?,?,?,?)").run("both", "reply", 1, "completed", 1767225600000, 1767225605000);
    db.exec("create table thread_items(thread_id,turn_id,rollout_ordinal,item_json,created_at_ms)");
    for (const [i, id] of ["db-only", "duplicate"].entries()) {
      const value = { type: "userMessage", id, content: [{ type: "text", text: replyTo(id) }] };
      db.prepare("insert into thread_items values(?,?,?,?,?)").run("both", "reply", i, JSON.stringify(value), 1767225602000);
    }
  });
  const rows = turn("reply", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", replyTo("duplicate"));
  rows.splice(2, 0, ask("2026-01-01T00:00:01Z", "duplicate", 2));
  await session(f, "both", rows);
  const { content } = await collect(f);
  assert.match(dateBlock(content, "2026-01-01"), /input_messages: 2\n      input_message_bytes: 6\n      agent_questions: 3/u);
  assert.doesNotMatch(content, /questionItemId|duplicate|db-only|선택 0/u);
});

test("질문 도구 문항은 미응답도 호출일에 한 번 세고 일반 문장과 응답은 중복 집계하지 않는다", async (t) => {
  const f = await fixture(t);
  const before = "2026-01-01T14:59:59Z", after = "2026-01-01T15:00:01Z";
  const call = ask(before, "two-choices", 2, "functions.request_user_input_async");
  const rows = turn("ask", before, after, "시작?");
  rows.splice(2, 0, call, call, row("response_item", before, { type: "message", role: "assistant", content: [{ text: "질문?" }] }));
  const next = turn("reply", after, "2026-01-01T15:00:05Z", replyTo("two-choices"));
  next.splice(2, 0, ask(after, "sync", 1, "request_user_input"));
  await session(f, "both", [...rows, ...next]);
  const { content } = await collect(f);
  assert.match(dateBlock(content, "2026-01-01"), /agent_questions: 2/u);
  assert.match(dateBlock(content, "2026-01-02"), /input_messages: 1\n      input_message_bytes: 3\n      agent_questions: 1/u);
  assert.doesNotMatch(content, /two-choices|질문\?|선택 0/u);
});

test("local_image 첨부를 세되 이미지 크기는 입력 byte와 자료 완전성에 영향을 주지 않는다", async (t) => {
  const f = await fixture(t);
  await session(f, "local-image", turn("local-image", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "요청", [
    { type: "local_image", path: "ignored-image" },
  ]));
  const { content } = await collect(f);
  const block = dateBlock(content, "2026-01-01");
  assert.match(block, /input_message_bytes: 6\n      agent_questions: 0\n      file_attachments: 1/u);
  assert.doesNotMatch(block, /text_attachments:/u);
  assert.match(block, /^      data_completeness: true$/mu);
});

test("상위 작업공간의 무관한 세션은 확인된 저장소의 날짜별 완전성을 낮추지 않는다", async (t) => {
  const f = await fixture(t);
  await session(f, "known", turn("known", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "대상 작업"));
  await session(f, "workspace-only", turn("workspace-only", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "기타 작업"), "vscode", null, f.root);
  const { content } = await collect(f);
  const block = dateBlock(content, "2026-01-01");
  assert.match(block, /sessions: 1\n      input_messages: 1/u);
  assert.match(block, /^      data_completeness: true$/mu);
});

test("상위 작업공간 세션의 다른 날짜 활동은 저장소 근거가 없는 turn의 귀속을 만들지 않는다", async (t) => {
  const f = await fixture(t);
  await session(f, "known", turn("known", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "확인된 작업"));
  const rows = [
    ...turn("unrelated", "2026-01-01T00:00:05Z", "2026-01-01T00:00:10Z", "작업공간 대화"),
    ...activity("later-target", "2026-01-02T00:00:00Z", "2026-01-02T00:00:05Z", f.repository),
  ];
  await session(f, "workspace-later", rows, "vscode", null, f.root);
  const { content } = await collect(f);
  assert.match(dateBlock(content, "2026-01-01"), /input_messages: 1/u);
  assert.match(dateBlock(content, "2026-01-01"), /^      data_completeness: true$/mu);
});

test("대상 저장소 안에서 시작한 세션의 미귀속 turn은 같은 날의 불완전성으로 남는다", async (t) => {
  const f = await fixture(t);
  await session(f, "known", turn("known", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "확인된 작업"));
  await session(f, "native-unknown", turn("native-unknown", "2026-01-01T00:00:05Z", "2026-01-01T00:00:10Z", "귀속 미확인"), "vscode", null);
  const { content } = await collect(f);
  assert.match(dateBlock(content, "2026-01-01"), /input_messages: 1/u);
  assert.match(dateBlock(content, "2026-01-01"), /^      data_completeness: false$/mu);
});

test("상위 작업공간의 실패한 대상 명령도 활동으로 남기되 실패 출력의 브랜치는 신뢰하지 않는다", async (t) => {
  const f = await fixture(t);
  await session(f, "known", turn("known", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "확인된 작업"));
  const rows = turn("failed-target", "2026-01-01T00:00:05Z", "2026-01-01T00:00:10Z", "실패한 검사");
  rows.splice(2, 0, row("event_msg", "2026-01-01T00:00:06Z", { type: "item_completed", item: {
    type: "CommandExecution", command: "git status --short --branch", cwd: f.repository,
    exitCode: 1, aggregatedOutput: `## ${branch}\n`,
  } }));
  await session(f, "failed-workspace", rows, "vscode", null, f.root);
  const { content } = await collect(f);
  assert.match(dateBlock(content, "2026-01-01"), /input_messages: 1/u);
  assert.match(dateBlock(content, "2026-01-01"), /^      data_completeness: false$/mu);
});

test("완료된 worklog 파일 변경은 현재 경로와 JSONL map 구조에서 브랜치를 연결한다", async (t) => {
  const f = await fixture(t);
  const rows = turn("changed", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "기록 작업");
  const worklogPath = f.path;
  rows.splice(2, 0, row("event_msg", "2026-01-01T00:00:04Z", { type: "item_completed", item: {
    type: "FileChange", status: "completed", changes: { [worklogPath]: { type: "update", move_path: null, unified_diff: "ignored" } },
  } }));
  rows.push(...turn("follow-up", "2026-01-01T00:00:05Z", "2026-01-01T00:00:10Z", "후속 작업"));
  await session(f, "changed", rows, "vscode", null, f.root);
  const { content } = await collect(f);
  const block = dateBlock(content, "2026-01-01");
  assert.match(block, /sessions: 1\n      input_messages: 2/u);
  assert.match(block, /total_work_time_ms: 10000/u);
  assert.match(block, /^      data_completeness: true$/mu);
});

test("여러 브랜치 worklog의 일괄 수정은 단일 브랜치 작업으로 귀속하지 않는다", async (t) => {
  const f = await fixture(t);
  const rows = turn("bulk", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "일괄 수정");
  rows.splice(2, 0, row("event_msg", "2026-01-01T00:00:04Z", { type: "item_completed", item: {
    type: "FileChange", status: "completed", changes: [f.path, join(f.worklogs, "feature__other.md")]
      .map((path) => ({ path, kind: { type: "update", move_path: null } })),
  } }));
  await session(f, "bulk", rows, "vscode", null, f.root);
  const { content } = await collect(f);
  assert.match(dateBlock(content, "2026-01-01"), /sessions: null/u);
});

test("검증 CLI의 저장소 식별자가 일치하는 결과만 브랜치 근거로 수집한다", async (t) => {
  const f = await fixture(t);
  const rows = turn("validation", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "검증 작업");
  rows.splice(2, 0,
    row("response_item", "2026-01-01T00:00:01Z", { type: "custom_tool_call", call_id: "validate", input: 'await tools.exec_command({cmd:"node scripts/worklog.mjs validate ."})' }),
    row("response_item", "2026-01-01T00:00:02Z", { type: "custom_tool_call_output", call_id: "validate", output: JSON.stringify({ output: `Final output:\n${JSON.stringify({ repository: "product-api-v2", branch, status: "OK" }, null, 2)}`, exit_code: 0 }) }),
    row("response_item", "2026-01-01T00:00:03Z", { type: "custom_tool_call", call_id: "other-validate", input: 'await tools.exec_command({cmd:"node scripts/worklog.mjs validate ."})' }),
    row("response_item", "2026-01-01T00:00:04Z", { type: "custom_tool_call_output", call_id: "other-validate", output: JSON.stringify({ repository: "other", branch: "feature/other", status: "OK" }) }));
  await session(f, "validation", rows, "vscode", null, f.root);
  const { content } = await collect(f);
  const block = dateBlock(content, "2026-01-01");
  assert.match(block, /sessions: 1\n      input_messages: 1/u);
  assert.match(block, /^      data_completeness: true$/mu);
});

test("Git 근거는 성공한 대상 저장소 명령만 읽고 현재 브랜치 표식을 우선한다", async (t) => {
  const f = await fixture(t);
  const other = join(f.root, "other");
  await mkdir(other);
  const rows = turn("git-evidence", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "Git 근거");
  const commands = [
    { cwd: other, command: "git status --short --branch", exitCode: 0, aggregatedOutput: "## feature/other" },
    { cwd: f.repository, command: "git branch --show-current", exitCode: 1, aggregatedOutput: "feature/failed" },
    { cwd: f.repository, command: "git status --branch", exitCode: 0, aggregatedOutput: `main\n## ${branch}\nfeature/unrelated` },
  ];
  rows.splice(2, 0, ...commands.map((command, index) => row("event_msg", `2026-01-01T00:00:0${index + 1}Z`, {
    type: "item_completed", item: { type: "CommandExecution", ...command },
  })));
  await session(f, "git-evidence", rows, "vscode", null, f.root);
  const { content } = await collect(f);
  assert.match(dateBlock(content, "2026-01-01"), /sessions: 1/u);
  assert.match(dateBlock(content, "2026-01-01"), /^      data_completeness: true$/mu);
});

test("성공한 Git switch 결과로 브랜치를 연결하고 checkout 이전 작업은 바꾸지 않는다", async (t) => {
  const f = await fixture(t);
  const rows = turn("switch", "2026-01-01T00:00:05Z", "2026-01-01T00:00:10Z", "브랜치 전환");
  rows.splice(2, 0, row("event_msg", "2026-01-01T00:00:07Z", { type: "item_completed", item: {
    type: "CommandExecution", cwd: f.repository, command: `git switch ${branch}`, exitCode: 0,
    aggregatedOutput: `Switched to branch '${branch}'`,
  } }));
  rows.unshift(...activity("before-switch", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", f.repository));
  await session(f, "switch", rows, "vscode", null, f.root);
  const { content } = await collect(f);
  assert.match(dateBlock(content, "2026-01-01"), /sessions: 1\n      input_messages: 1/u);
  assert.match(dateBlock(content, "2026-01-01"), /^      data_completeness: false$/mu);
});

test("CLI 대상은 해당 turn에만 적용하고 이후 작업은 마지막 Git 근거를 유지한다", async (t) => {
  const f = await fixture(t);
  const first = turn("snapshot", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "현재 브랜치");
  first.splice(2, 0, row("event_msg", "2026-01-01T00:00:01Z", { type: "item_completed", item: {
    type: "CommandExecution", cwd: f.repository, command: "node scripts/snapshot-repository.mjs .", exitCode: 0,
    aggregatedOutput: JSON.stringify({ repository: f.repository, branch }),
  } }));
  const second = turn("other-target", "2026-01-01T00:00:05Z", "2026-01-01T00:00:10Z", "다른 대상 조사");
  second.splice(2, 0, row("event_msg", "2026-01-01T00:00:06Z", { type: "item_completed", item: {
    type: "CommandExecution", cwd: f.repository, command: "node scripts/worklog.mjs validate . feature/other", exitCode: 0,
    aggregatedOutput: JSON.stringify({ repository: "product-api-v2", branch: "feature/other", status: "OK" }),
  } }));
  const third = turn("after-target", "2026-01-01T00:00:10Z", "2026-01-01T00:00:15Z", "현재 브랜치 후속 작업");
  await session(f, "known-current", [...first, ...second, ...third], "vscode", null, f.root);
  const { content } = await collect(f);
  assert.match(dateBlock(content, "2026-01-01"), /sessions: 1\n      input_messages: 2/u);
});

test("파일명에 원래 있던 이중 밑줄은 worklog H1의 브랜치 이름대로 연결한다", async (t) => {
  const f = await fixture(t);
  const exactBranch = "feature/name__part", exactPath = join(f.worklogs, "feature__name__part.md");
  await writeFile(exactPath, body.replace(branch, exactBranch));
  const rows = turn("exact-name", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "이름 확인");
  rows.splice(2, 0, row("event_msg", "2026-01-01T00:00:04Z", { type: "item_completed", item: {
    type: "FileChange", status: "completed", changes: [{ path: exactPath, kind: { type: "update", move_path: null } }],
  } }));
  await session(f, "exact-name", rows, "vscode", null, f.root);
  await collect(f);
  assert.match(dateBlock(await readFile(exactPath, "utf8"), "2026-01-01"), /sessions: 1\n      input_messages: 1/u);
});

test("일반 Git branch의 현재 표식과 log의 HEAD 장식은 다른 브랜치 목록과 구분한다", async (t) => {
  const f = await fixture(t);
  const cases = [
    ["plain-branch", "git branch", `  feature/other\n* ${branch}\n  main\n`],
    ["decorated-log", "git log --oneline --decorate -5", `abc1234 (HEAD -> ${branch}, origin/feature/other) fixture\ndef5678 (main) fixture\n`],
  ];
  for (const [id, command, aggregatedOutput] of cases) {
    const rows = turn(id, "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "조회 작업");
    rows.splice(2, 0, row("event_msg", "2026-01-01T00:00:02Z", { type: "item_completed", item: {
      type: "CommandExecution", cwd: f.repository, command, exitCode: 0, aggregatedOutput,
    } }));
    await session(f, id, rows, "vscode", null, f.root);
  }
  const { content } = await collect(f);
  const block = dateBlock(content, "2026-01-01");
  assert.match(block, /sessions: 2\n      input_messages: 2/u);
  assert.match(block, /total_work_time_ms: 5000\n      concurrent_work_time_ms: 5000/u);
  assert.match(block, /^      data_completeness: true$/mu);
});

test("인덱스가 검증된 배치에서도 외부 cwd의 Git 결과를 대상 브랜치에 섞지 않는다", async (t) => {
  const f = await fixture(t);
  const other = join(f.root, "other");
  await mkdir(other);
  const rows = turn("batch-scope", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "병렬 조회");
  const input = `const results=await Promise.all([tools.exec_command({cmd:"git branch --show-current",workdir:${JSON.stringify(f.repository)}}),tools.exec_command({cmd:"git branch --show-current",workdir:${JSON.stringify(other)}})]);results.forEach((result,index)=>text({index,...result}));`;
  rows.splice(2, 0,
    row("response_item", "2026-01-01T00:00:01Z", { type: "custom_tool_call", call_id: "batch", name: "functions.exec", input }),
    row("response_item", "2026-01-01T00:00:02Z", { type: "custom_tool_call_output", call_id: "batch", output: JSON.stringify([
      { index: 1, output: "feature/foreign\n", exit_code: 0 },
      { index: 0, output: `${branch}\n`, exit_code: 0 },
    ]) }));
  await session(f, "batch-scope", rows, "vscode", null, f.root);
  const { content } = await collect(f);
  const block = dateBlock(content, "2026-01-01");
  assert.match(block, /sessions: 1\n      input_messages: 1/u);
  assert.match(block, /^      data_completeness: true$/mu);
});

test("checkout 이력은 1초 정밀도 여유와 turn 전체 구간을 확인한다", async (t) => {
  const f = await fixture(t);
  checkoutFixture(f);
  const result = metadataValue(String.raw`
const history=m.checkout_history(args[2]);
const interval=(start,end)=>m.stable_checkout(history,m.instant('2026-01-01T00:00:'+start+'Z'),m.instant('2026-01-01T00:00:'+end+'Z'));
console.log(JSON.stringify([
    interval('00.999','05'), interval('01','05'), interval('02','20'),
    interval('02','20.001'), interval('20.999','25'), interval('21','25'),
]));
`, f.repository);
  assert.deepEqual(result, [null, branch, branch, null, null, "main"]);

  await session(f, "stable-root", activity("stable-root", "2026-01-01T00:00:02Z", "2026-01-01T00:00:05Z", f.repository), "vscode", null);
  await session(f, "crossing-checkout", activity("crossing-checkout", "2026-01-01T00:00:19Z", "2026-01-01T00:00:21Z", f.repository), "vscode", null);
  const { content } = await collect(f);
  const block = dateBlock(content, "2026-01-01");
  assert.match(block, /sessions: 1\n      input_messages: 1/u);
  assert.match(block, /total_work_time_ms: 3000\n      concurrent_work_time_ms: 0/u);
  assert.match(block, /^      data_completeness: false$/mu);
});

test("linked worktree의 작업에는 원본 작업 트리의 checkout 이력을 적용하지 않는다", async (t) => {
  const f = await fixture(t);
  checkoutFixture(f);
  const linked = join(f.root, "linked");
  git(f.repository, ["worktree", "add", "-q", "-b", "feature/linked", linked], "2026-01-01T00:00:30Z");
  await session(f, "linked-only", activity("linked-only", "2026-01-01T00:00:02Z", "2026-01-01T00:00:05Z", linked), "vscode", null, linked);
  const mixed = activity("mixed-worktrees", "2026-01-01T00:00:06Z", "2026-01-01T00:00:09Z", f.repository);
  mixed.splice(3, 0, row("event_msg", "2026-01-01T00:00:07Z", { type: "item_completed", item: {
    type: "CommandExecution", command: "pwd", cwd: linked, exitCode: 0, aggregatedOutput: linked,
  } }));
  await session(f, "mixed-worktrees", mixed, "vscode", null);
  const { content } = await collect(f);
  const block = dateBlock(content, "2026-01-01");
  assert.match(block, /sessions: null\n      input_messages: null/u);
  assert.match(block, /^      data_completeness: null$/mu);
});

test("비동기 질문 도구의 이름을 검색한 명령은 사용자 응답 대기로 간주하지 않는다", async (t) => {
  const f = await fixture(t);
  const rows = turn("search-async-name", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "검색");
  rows.splice(2, 0,
    row("response_item", "2026-01-01T00:00:01Z", { type: "custom_tool_call", call_id: "search-async", input: 'await tools.exec_command({cmd:"rg request_user_input_async README.md"})' }),
    row("response_item", "2026-01-01T00:00:02Z", { type: "custom_tool_call_output", call_id: "search-async", output: JSON.stringify({ output: "fixture", exit_code: 0 }) }));
  await session(f, "search-async-name", rows);
  const { content } = await collect(f);
  const block = dateBlock(content, "2026-01-01");
  assert.match(block, /sessions: 1\n      input_messages: 1\n      input_message_bytes: 6/u);
  assert.match(block, /total_work_time_ms: 5000\n      concurrent_work_time_ms: 0/u);
  assert.match(block, /^      data_completeness: true$/mu);
});

test("중앙 기록은 같은 원본 Git의 각 worktree 이력으로 집계하고 반복 실행해도 값을 보존한다", async (t) => {
  const f = await fixture(t);
  checkoutFixture(f);
  const linked = join(f.root, "linked");
  git(f.repository, ["worktree", "add", "-q", "-b", "feature/linked", linked], "2026-01-01T00:00:30Z");
  git(linked, ["switch", branch], "2026-01-01T00:00:40Z");
  git(linked, ["switch", "feature/linked"], "2026-01-01T00:00:50Z");
  await session(f, "root-worktree", activity("root-worktree", "2026-01-01T00:00:02Z", "2026-01-01T00:00:05Z", f.repository), "vscode", null);
  await session(f, "linked-worktree", activity("linked-worktree", "2026-01-01T00:00:42Z", "2026-01-01T00:00:45Z", linked), "vscode", null, linked);
  const first = await collect(f), second = await collect(f);
  assert.equal(first.content, second.content);
  const block = dateBlock(first.content, "2026-01-01");
  assert.match(block, /sessions: 2\n      input_messages: 2/u);
  assert.match(block, /total_work_time_ms: 6000\n      concurrent_work_time_ms: 0/u);
  assert.match(block, /^      data_completeness: true$/mu);
  assert.equal(first.content.slice(first.content.indexOf(`# Worklog:`)), body);
});

test("다른 저장소의 중앙 기록과 같은 이름의 별도 clone 세션을 섞지 않는다", async (t) => {
  const f = await fixture(t);
  const otherLogs = join(f.root, "other", dataRoot, "worklogs", "product-api-v1");
  await mkdir(otherLogs, { recursive: true });
  const otherPath = join(otherLogs, "feature__example.md");
  await writeFile(otherPath, body);
  const otherRows = turn("other-record", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "다른 저장소 기록");
  otherRows.splice(2, 0, row("event_msg", "2026-01-01T00:00:04Z", { type: "item_completed", item: {
    type: "FileChange", status: "completed", changes: [{ path: otherPath, kind: { type: "update" } }],
  } }));
  await session(f, "other-record", otherRows, "vscode", null, f.root);
  const clone = join(f.root, "clone", "product-api-v2");
  await mkdir(clone, { recursive: true });
  git(clone, ["init", "-q", "-b", "main"]);
  await session(f, "clone-record", turn("clone-record", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "다른 clone"), "vscode", branch, clone);
  const cloneRows = turn("clone-query", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "다른 clone 검증");
  cloneRows.splice(2, 0, row("event_msg", "2026-01-01T00:00:04Z", { type: "item_completed", item: {
    type: "CommandExecution", cwd: clone, command: "node scripts/worklog.mjs validate .", exitCode: 0,
    aggregatedOutput: JSON.stringify({ repository: "product-api-v2", branch, status: "OK" }),
  } }));
  await session(f, "clone-query", cloneRows, "vscode", null, f.root);
  await session(f, "target", turn("target", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "대상 저장소"));
  const { content } = await collect(f);
  assert.match(dateBlock(content, "2026-01-01"), /sessions: 1\n      input_messages: 1/u);
  assert.match(dateBlock(content, "2026-01-01"), /^      data_completeness: true$/mu);
  assert.equal(await readFile(otherPath, "utf8"), body);
});

test("작업공간 중앙 경로의 다른 저장소 기록은 현재 저장소 활동으로 귀속하지 않는다", async (t) => {
  const f = await fixture(t);
  const otherLogs = join(f.worklogs, "..", "product-api-v1");
  await mkdir(otherLogs);
  const rows = turn("other-in-source", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "다른 저장소 기록");
  rows.splice(2, 0, row("event_msg", "2026-01-01T00:00:04Z", { type: "item_completed", item: {
    type: "FileChange", status: "completed", changes: [{ path: join(otherLogs, "feature__example.md"), kind: { type: "update" } }],
  } }));
  await session(f, "other-in-source", rows);
  await session(f, "target", turn("target", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "대상 저장소"));
  const { content } = await collect(f);
  assert.match(dateBlock(content, "2026-01-01"), /sessions: 1\n      input_messages: 1/u);
  assert.match(dateBlock(content, "2026-01-01"), /^      data_completeness: true$/mu);
});


test("메타데이터 수집 중 다른 작업이 고친 기록 본문은 덮어쓰지 않는다", async (t) => {
  const f = await fixture(t);
  const result = metadataValue(String.raw`
const path=args[4];
// 잠금 대기 전이 아닌, 읽기를 마치고 쓰기를 준비한 시점에 외부 편집을 재현한다.
const pending=m.collect(resolve(args[2]),resolve(args[3]),dirname(path),{capture(){
  writeFileSync(path,readFileSync(path,'utf8')+'\n동시 작성한 후속 내용\n');
}});
try { await pending; console.log(JSON.stringify({error:null})); }
catch(error) { console.log(JSON.stringify({error:error.message})); }
`, f.repository, f.sessions, f.path);
  assert.match(result.error, /갱신 중 변경/u);
  assert.equal(await readFile(f.path, "utf8"), `${body}\n동시 작성한 후속 내용\n`);
});


test("다른 저장소의 JSONL 세션도 대상 활동을 집계하고 실패 명령의 미귀속을 보존한다", async (t) => {
  const f = await fixture(t, "product-api-v1");
  const server = join(f.root, "product-api-v2");
  await mkdir(server);
  git(server, ["init", "-q", "-b", "main"]);
  const rows = turn("before-target", "2026-01-01T00:00:00Z", "2026-01-01T00:00:01Z", "서버 작업");
  const target = turn("target-command", "2026-01-01T00:00:02Z", "2026-01-01T00:00:05Z", "프론트 작업");
  target.splice(2, 0, row("event_msg", "2026-01-01T00:00:03Z", { type: "item_completed", item: {
    type: "CommandExecution", command: "git branch --show-current", cwd: f.repository,
    aggregatedOutput: branch, exitCode: 0,
  } }));
  const changed = turn("target-file", "2026-01-01T00:00:05Z", "2026-01-01T00:00:06Z", "프론트 수정");
  changed.splice(2, 0, row("event_msg", "2026-01-01T00:00:05Z", { type: "item_completed", item: {
    type: "FileChange", status: "completed", changes: [{ path: join(f.repository, "source.ts"), kind: { type: "update" } }],
  } }));
  const foreign = activity("server-again", "2026-01-01T00:00:07Z", "2026-01-01T00:00:08Z", server);
  const failed = turn("failed-target", "2026-01-01T00:00:11Z", "2026-01-01T00:00:12Z", "실패한 대상 명령");
  failed.splice(2, 0, row("event_msg", "2026-01-01T00:00:11Z", { type: "item_completed", item: {
    type: "CommandExecution", command: "git branch --show-current", cwd: f.repository,
    aggregatedOutput: branch, exitCode: 1,
  } }));
  const central = turn("target-central", "2026-01-01T00:00:15Z", "2026-01-01T00:00:17Z", "중앙 기록");
  central.splice(2, 0, row("event_msg", "2026-01-01T00:00:16Z", { type: "item_completed", item: {
    type: "FileChange", status: "completed", changes: [{ path: f.path, kind: { type: "update" } }],
  } }));
  rows.push(...target, ...changed, ...foreign,
    ...turn("unproven-after", "2026-01-01T00:00:09Z", "2026-01-01T00:00:10Z", "귀속 미확인"), ...failed,
    ...central, ...turn("unproven-follow-up", "2026-01-01T00:00:18Z", "2026-01-01T00:00:19Z", "귀속 미확인 후속"));
  await session(f, "cross-repository", rows, "vscode", "feature/server", server);
  await session(f, "unrelated-invalid", [{ type: "event_msg", timestamp: "2026-01-01T00:00:00Z", payload: "invalid" }], "vscode", "feature/server", server);
  const { content, summary } = await collect(f);
  const block = dateBlock(content, "2026-01-01");
  assert.match(block, /sessions: 1\n      input_messages: 3/u);
  assert.match(block, /total_work_time_ms: 6000\n      concurrent_work_time_ms: 0/u);
  assert.match(block, /^      data_completeness: false$/mu);
  assert.equal(summary.diagnostics.invalid_items, 0);
});

test("다른 저장소에서 시작한 DB 세션도 대상 활동을 읽고 JSONL 중복을 제거한다", sqliteTestOptions, async (t) => {
  const f = await fixture(t, "product-api-v1");
  const server = join(f.root, "product-api-v2");
  await mkdir(server);
  git(server, ["init", "-q", "-b", "main"]);
  const items = [
    { type: "userMessage", id: "message-cross-db-turn", content: [{ type: "text", text: "대상 작업" }, { type: "localImage", path: "ignored-image" }] },
    { type: "commandExecution", command: "git branch --show-current", cwd: f.repository, exitCode: 0, aggregatedOutput: branch },
  ];
  const turns = [
    { id: "cross-db-turn", start: 1767225600000, end: 1767225605000, items },
    { id: "cross-db-unproven", start: 1767225606000, end: 1767225607000,
      items: [{ type: "userMessage", id: "unproven", content: [{ type: "text", text: "귀속 미확인" }] }] },
  ];
  database(join(f.sessions, "state_1.sqlite"), (connection) => {
    connection.exec("create table threads(id,cwd,source,git_branch)");
    connection.prepare("insert into threads values(?,?,?,?)").run("cross-db", server, "vscode", "feature/server");
  });
  database(join(f.sessions, "thread_history_1.sqlite"), (connection) => {
    connection.exec("create table thread_turns(thread_id,turn_id,rollout_ordinal,status,started_at,completed_at)");
    connection.exec("create table thread_items(thread_id,turn_id,rollout_ordinal,item_json,created_at_ms)");
    turns.forEach((turn, index) => {
      connection.prepare("insert into thread_turns values(?,?,?,?,?,?)").run("cross-db", turn.id, index, "completed", turn.start, turn.end);
      turn.items.forEach((item, position) => connection.prepare("insert into thread_items values(?,?,?,?,?)")
        .run("cross-db", turn.id, position, JSON.stringify(item), turn.start));
    });
  });
  await session(f, "cross-db", turn("cross-db-turn", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "대상 작업"), "vscode", "feature/server", server);
  const { content } = await collect(f);
  const block = dateBlock(content, "2026-01-01");
  assert.match(block, /sessions: 1\n      input_messages: 1/u);
  assert.match(block, /file_attachments: 1/u);
  assert.match(block, /total_work_time_ms: 5000\n      concurrent_work_time_ms: 0/u);
  assert.match(block, /^      data_completeness: true$/mu);
});

test("중앙 저장소 디렉터리가 아직 없으면 빈 기록으로 응답하고 상위 경계는 검증한다", async (t) => {
  const f = await fixture(t);
  await rm(f.worklogs, { recursive: true });
  const empty = spawnSync(process.execPath, [metadata, "--repository", f.repository, "--worklogs", f.worklogs, "--session-root", f.sessions], { encoding: "utf8" });
  assert.equal(empty.status, 0, empty.stderr);
  assert.deepEqual(JSON.parse(empty.stdout), { files: 0, dates: 0 });
  const invalid = spawnSync(process.execPath, [metadata, "--repository", f.repository, "--worklogs", join(f.root, "missing", "product-api-v2"), "--session-root", f.sessions], { encoding: "utf8" });
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /data\/worklogs/u);
});

test("표준 기록 폴더가 아닌 임의 경로에서는 본문을 바꾸거나 지표를 생성하지 않는다", async (t) => {
  const f = await fixture(t);
  const custom = join(f.root, "custom");
  await rename(f.worklogs, custom);
  await assert.rejects(collectMetadata(f.repository, f.sessions, custom), /data\/worklogs/u);
  assert.deepEqual(await readdir(custom), ["feature__example.md"]);
  assert.equal(await readFile(join(custom, "feature__example.md"), "utf8"), body);
  await assert.rejects(readdir(join(f.root, dataRoot, "metric")), { code: "ENOENT" });
});


test("단일 하네스 CLI의 명시 저장소 인수는 workdir 기준으로 해석하고 합성 명령·clone은 거부한다", async (t) => {
  const f = await fixture(t, "product-api-v1");
  const server = join(f.root, "product-api-v2"), clone = join(f.root, "clone", "product-api-v1");
  for (const repository of [server, clone]) {
    await mkdir(repository, { recursive: true });
    git(repository, ["init", "-q", "-b", "main"]);
  }
  const result = metadataValue(String.raw`
const [target,server,workspace]=args.slice(2,5);
const scope=(command)=>[...m.command_scope(JSON.stringify({cmd:command,workdir:server}),workspace,target)].sort();
const commands=['path','validate','check','metadata'].map(action=>'node scripts/worklog.mjs '+action+' ../product-api-v1');
commands.push('node scripts/snapshot-repository.mjs ../product-api-v1',
          'node scripts/worklog.mjs path ../clone/product-api-v1',
          'node scripts/worklog.mjs path ../product-api-v1; node scripts/worklog.mjs path ../clone/product-api-v1',
          'node scripts/worklog.mjs path "$TARGET_REPOSITORY"');
console.log(JSON.stringify(commands.map(scope)));
`, f.repository, server, f.root);
  assert.deepEqual(result, [[true], [true], [true], [true], [true], [false], [false], [false]]);
});

test("다른 cwd의 JSON exec 인수와 nested CLI 결과는 명시한 대상 저장소의 중앙 기록에 귀속한다", async (t) => {
  const f = await fixture(t, "product-api-v1");
  const server = join(f.root, "product-api-v2");
  await mkdir(server);
  git(server, ["init", "-q", "-b", "main"]);
  const command = "node scripts/worklog.mjs path ../product-api-v1";
  const output = JSON.stringify({ repository: "product-api-v1", branch, path: f.path });
  const direct = turn("json-target", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "명시 대상 조회");
  direct.splice(2, 0, row("event_msg", "2026-01-01T00:00:03Z", { type: "item_completed", item: {
    type: "CommandExecution", cwd: f.root, command: JSON.stringify({ cmd: command, workdir: server }),
    aggregatedOutput: output, exitCode: 0,
  } }));
  await session(f, "json-target", direct, "vscode", "feature/server", server);
  const nested = turn("nested-target", "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "nested 대상 조회");
  nested.splice(2, 0,
    row("response_item", "2026-01-01T00:00:01Z", { type: "custom_tool_call", call_id: "explicit-target", name: "functions.exec",
      input: `await tools.exec_command({cmd:${JSON.stringify(command)},workdir:${JSON.stringify(server)}})` }),
    row("response_item", "2026-01-01T00:00:02Z", { type: "custom_tool_call_output", call_id: "explicit-target",
      output: JSON.stringify({ output, exit_code: 0 }) }));
  await session(f, "nested-target", nested, "vscode", "feature/server", server);
  const { content } = await collect(f);
  const block = dateBlock(content, "2026-01-01");
  assert.match(block, /sessions: 2\n      input_messages: 2/u);
  assert.match(block, /total_work_time_ms: 5000\n      concurrent_work_time_ms: 5000/u);
  assert.match(block, /^      data_completeness: true$/mu);
});

test("perf 브랜치의 Git 상태·전환·하네스 출력으로 실제 날짜별 지표를 집계한다", async (t) => {
  const perf = "perf/batch-validation-report";
  for (const evidence of ["status", "checkout", "tool"]) {
    const f = await fixture(t);
    await rm(f.path);
    f.path = join(f.worklogs, "perf__batch-validation-report.md");
    await writeFile(f.path, body.replaceAll(branch, perf));
    const rows = turn(`perf-${evidence}`, "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z", "성능 개선");
    const command = evidence === "status" ? "git status --short --branch"
      : evidence === "checkout" ? `git switch -c ${perf}`
        : `node scripts/worklog.mjs path ${JSON.stringify(f.repository)}`;
    const output = evidence === "status" ? `## ${perf}...origin/${perf}\n`
      : evidence === "checkout" ? `Switched to a new branch '${perf}'\n`
        : JSON.stringify({ status: "OK", repository: "product-api-v2", branch: perf, path: f.path });
    rows.splice(2, 0, row("event_msg", "2026-01-01T00:00:01Z", { type: "item_completed", item: {
      type: "CommandExecution", command, cwd: f.repository, aggregatedOutput: output, exitCode: 0,
    } }));
    await session(f, `perf-${evidence}`, rows, "vscode", null);
    const { content } = await collect(f);
    const block = dateBlock(content, "2026-01-01");
    assert.match(block, /sessions: 1\n      input_messages: 1/u, evidence);
    assert.match(block, /total_work_time_ms: 5000\n      concurrent_work_time_ms: 0/u, evidence);
    assert.match(block, /^      data_completeness: true$/mu, evidence);
  }
});

test("임의의 유효한 Git 브랜치를 허용하고 잘못된 이름·detached HEAD는 관측하지 않는다", () => {
  const names = ["perf/batch-validation-report", "maintenance/custom", "simple-branch",
    "HEAD", "@{-1}", "-bad", "bad..name", "bad.lock", "bad name", "bad~name", "bad:ref"];
  const result = metadataValue(String.raw`
const names=JSON.parse(args[2]);
console.log(JSON.stringify(names.map(name=>({valid:m.valid_branch(name),observed:m.observed_branch('git branch --show-current',name+'\n')}))));
`, JSON.stringify(names));
  assert.deepEqual(result.slice(0, 3), names.slice(0, 3).map((name) => ({ valid: true, observed: name })));
  assert.deepEqual(result.slice(3), names.slice(3).map(() => ({ valid: false, observed: null })));
});

test("복합 명령의 bare Git 결과와 후속 한 단어 출력으로 브랜치를 추측하지 않는다", () => {
  const result = metadataValue(String.raw`
const shell=(command)=>"/bin/zsh -lc '"+command.replaceAll("'","'\"'\"'")+"'";
const queries=['git branch --show-current; echo true',
         'git branch --show-current\necho maintenance/custom',
         shell('git rev-parse --abbrev-ref HEAD; echo maintenance/custom')];
const outputs=['HEAD\ntrue\n','HEAD\nmaintenance/custom\n','HEAD\nmaintenance/custom\n'];
const rejected=queries.map((command,index)=>m.observed_branch(command,outputs[index]));
const allowed=['git branch --show-current',shell('git branch --show-current')].map(command=>m.observed_branch(command,'maintenance/custom\n'));
const marked=[m.observed_branch('git status --short --branch; echo true','## perf/example\ntrue\n'),
        m.observed_branch('git log -1 --oneline --decorate; echo true','abc (HEAD -> perf/example) change\ntrue\n'),
        m.observed_branch('git switch perf/example; echo true',"Switched to branch 'perf/example'\ntrue\n")];
console.log(JSON.stringify({rejected,allowed,marked}));
`);
  assert.deepEqual(result.rejected, [null, null, null]);
  assert.deepEqual(result.allowed, ["maintenance/custom", "maintenance/custom"]);
  assert.deepEqual(result.marked, ["perf/example", "perf/example", "perf/example"]);
});

test("실제 Git 조회 종류와 일치하는 표식만 읽고 문서 제목·Java 연산·문자열 속 Git은 거부한다", () => {
  const cases = [
    ["git status --short; cat notes.md", "## 2026-10-28 상품 옵션 변경\n", null],
    ["git status --short; sed -n '1,100p' Source.java", "                * growing.size();\n", null],
    ["git branch --show-current\ngit status --short\nsed -n '1,100p' Source.java", "feature/example\n                * growing.size();\n", null],
    ["python3 -c 'print(\"git status --branch\")'", "## perf/fake\n", null],
    ["echo 'git branch'", "* perf/fake\n", null],
    ["cat 'git status --branch'", "## perf/fake\n", null],
    ["python3 -c 'print(\"git switch\")'", "Switched to branch 'perf/fake'\n", null],
    ["git status --short; echo 'On branch perf/fake'", "On branch perf/fake\n", null],
    ["git status --short --branch; cat notes.md", "## perf/actual...origin/perf/actual [ahead 1, behind 2]\n## 2026-11-03 작업\n", "perf/actual"],
    ["git status; cat notes.md", "On branch perf/actual\nOn branch perf/fake 추가 설명\n", "perf/actual"],
    ["git branch -vv", "* perf/actual 1234567 [origin/perf/actual] change\n  feature/other 7654321 change\n", "perf/actual"],
    ["git status --short --branch; cat notes.md", "## perf/one\n## perf/two\n", "__unresolved_branch__"],
    ["git branch; cat Source.java", "* perf/actual\n                * growing.size();\n", "__unresolved_branch__"],
    ["git status --short --branch; cat notes.md", "## HEAD (no branch)\n## perf/fake\n", "__unresolved_branch__"],
  ];
  const result = metadataValue(String.raw`
const cases=JSON.parse(args[2]);
console.log(JSON.stringify(cases.map(([command,output])=>m.observed_branch(command,output))));
`, JSON.stringify(cases));
  assert.deepEqual(result, cases.map(([, , expected]) => expected));
});

test("뒤따른 성공 명령으로 숨겨진 조건부 Git은 버리고 마지막 AND 체인의 성공 조회는 유지한다", async (t) => {
  const f = await fixture(t);
  const cases = [
    ["false && git status --short --branch; echo '## perf/fake'", "## perf/fake\n", 0],
    ["true || git branch; echo '* perf/fake'", "* perf/fake\n", 0],
    [`cd ${JSON.stringify(f.repository)} && git status -sb`, "## perf/actual...origin/perf/actual\n", 0],
    [`cd ${JSON.stringify(f.repository)} && git status -sb`, "## perf/actual\n", 1],
    ["git status -sb && echo done", "## perf/actual\ndone\n", 0],
    ["false && git status -sb || echo '## perf/fake'", "## perf/fake\n", 0],
  ];
  const result = metadataValue(String.raw`
const cases=JSON.parse(args[2]);
console.log(JSON.stringify(cases.map(([command,output,exit_code])=>m.observed_branch(command,output,args[3],args[3],exit_code))));
`, JSON.stringify(cases), f.repository);
  assert.deepEqual(result, [null, null, "perf/actual", null, "perf/actual", null]);
});

test("리터럴 셸 토큰은 공백 경로·빈 인수·따옴표 속 연산자와 주석 경계를 보존한다", () => {
  const result = metadataValue(String.raw`
const options={punctuation:';&|<>()\n',whitespace:' \t\r',comments:true};
let invalid=false;try{m.shell_tokens("git 'unclosed");}catch{invalid=true;}
console.log(JSON.stringify({
  quoted:m.shell_tokens('node "a b/worklog.mjs" "" path'),
  operator:m.shell_tokens("echo 'x;y' && git status -sb",options),
  comments:m.shell_tokens('echo word#comment\nnext',options),
  literal:m.literal_cli_repository('node "a b/worklog.mjs" path "../target repo"'),
  invalid,
}));
`);
  assert.deepEqual(result, {
    quoted: ["node", "a b/worklog.mjs", "", "path"],
    operator: ["echo", "x;y", "&&", "git", "status", "-sb"],
    comments: ["echo", "word", "next"], literal: "../target repo", invalid: true,
  });
});

test("SQLite의 큰 이스케이프 본문도 CLI 문자열 출력에 지연되지 않고 날짜별 지표를 읽는다", sqliteTestOptions, async (t) => {
  const f = await fixture(t);
  database(join(f.sessions, "state_1.sqlite"), (connection) => {
    connection.exec("CREATE TABLE threads(id,cwd,source,git_branch)");
    connection.prepare("INSERT INTO threads VALUES(?,?,?,?)").run("large-thread", f.repository, "vscode", branch);
  });
  database(join(f.sessions, "thread_history_1.sqlite"), (connection) => {
    connection.exec("CREATE TABLE thread_turns(thread_id,turn_id,rollout_ordinal,status,started_at,completed_at)");
    connection.prepare("INSERT INTO thread_turns VALUES(?,?,?,?,?,?)").run("large-thread", "large-turn", 1n, "completed", 1767225600000n, 1767225605000n);
    connection.exec("CREATE TABLE thread_items(thread_id,turn_id,rollout_ordinal,item_json,created_at_ms)");
    const insert = connection.prepare("INSERT INTO thread_items VALUES(?,?,?,?,?)");
    insert.run("large-thread", "large-turn", 1n, JSON.stringify({ type: "userMessage", id: "input", content: [{ type: "text", text: "요청" }] }), 1767225600000n);
    insert.run("large-thread", "large-turn", 2n, JSON.stringify({ type: "agentMessage", text: '\\"'.repeat(300_000) }), 1767225605000n);
  });
  const { content, summary } = await collect(f);
  assert.deepEqual(summary.diagnostics, { invalid_items: 0, database_errors: 0, jsonl_errors: 0 });
  assert.match(dateBlock(content, "2026-01-01"), /sessions: 1\n      input_messages: 1\n      input_message_bytes: 6/u);
  assert.match(dateBlock(content, "2026-01-01"), /total_work_time_ms: 5000\n      concurrent_work_time_ms: 0\n      data_completeness: true/u);
  assert.equal(content.slice(content.indexOf("# Worklog:")), body);
});

// Checkout 후보와 여러 브랜치의 귀속

const branches = ["feature/alpha", "feature/beta", "feature/gamma"];



async function checkoutHistoryFixture(t) {
  const root = await mkdtemp(join(tmpdir(), "worklog-metadata-checkout-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repository = join(root, "product-api-v2"), sessions = join(root, "source");
  const worklogs = join(root, dataRoot, "worklogs", "product-api-v2");
  await mkdir(repository);
  await mkdir(join(sessions, "sessions"), { recursive: true });
  await mkdir(worklogs, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repository]);
  git(repository, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "--allow-empty", "-m", "fixture"], "2025-12-31T23:59:50Z");
  git(repository, ["switch", "-c", branches[0]], "2026-01-01T00:00:00Z");
  git(repository, ["switch", "-c", branches[1]], "2026-01-01T00:00:20Z");
  git(repository, ["switch", branches[0]], "2026-01-01T00:00:40Z");
  git(repository, ["switch", "-c", branches[2]], "2026-01-01T00:01:00Z");
  git(repository, ["switch", "main"], "2026-01-01T00:01:20Z");
  for (const branch of branches) {
    const body = `# Worklog: ${branch}\n\n## 2026-01-01 작업\n\n결과를 확인했다.\n\n### 변경 사항\n\n- 경계를 수정했다.\n\n### 검증 결과\n\n- 기록을 대조했다.\n`;
    await writeFile(join(worklogs, `${branch.replace("/", "__")}.md`), body);
  }
  return { root, repository, sessions, worklogs };
}



async function checkoutSession(f, id, start, end, gitBranch = null, extraWorktree = null) {
  const rows = [
    { type: "session_meta", payload: { id, cwd: f.repository, source: "vscode", ...(gitBranch ? { git: { branch: gitBranch } } : {}) } },
    row("event_msg", start, { type: "task_started", turn_id: id }),
    row("response_item", start, { type: "message", id: `input-${id}`, role: "user", content: [{ type: "input_text", text: "작업" }] }),
    row("event_msg", start, { type: "item_completed", item: { type: "CommandExecution", command: "pwd", cwd: f.repository, exitCode: 0, aggregatedOutput: f.repository } }),
    ...(extraWorktree ? [row("event_msg", start, { type: "item_completed", item: { type: "CommandExecution", command: "pwd", cwd: extraWorktree, exitCode: 0, aggregatedOutput: extraWorktree } })] : []),
    row("event_msg", end, { type: "task_complete", turn_id: id }),
  ];
  await writeFile(join(f.sessions, "sessions", `${id}.jsonl`), rows.map(JSON.stringify).join("\n"));
}

async function collectCheckouts(f) {
  const result = spawnSync(process.execPath, [metadata, "--repository", f.repository, "--worklogs", f.worklogs, "--session-root", f.sessions], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const contents = await Promise.all(branches.map(branch => readFile(join(f.worklogs, `${branch.replace("/", "__")}.md`), "utf8")));
  return { summary: JSON.parse(result.stdout), contents };
}

test("checkout 후보는 1초 오차에서 이전·새 브랜치를 보존하고 안정 구간을 약화하지 않는다", () => {
  const history = [[[0, "feature/alpha"], [10000, "feature/beta"], [20000, "feature/alpha"]], 30000];
  const intervals = [[1000, 9000], [9500, 10500], [10000, 10000], [10500, 10800], [11000, 19000], [5000, 25000]];
  const result = intervals.map(([start, end]) => ({ candidates: [...checkout_candidates(history, start, end)].sort(), stable: stable_checkout(history, start, end) }));
  assert.deepEqual(result, [
    { candidates: [branches[0]], stable: branches[0] },
    { candidates: [branches[0], branches[1]], stable: null },
    { candidates: [branches[0], branches[1]], stable: branches[0] },
    { candidates: [branches[0], branches[1]], stable: null },
    { candidates: [branches[1]], stable: branches[1] },
    { candidates: [branches[0], branches[1]], stable: null },
  ]);
});

test("checkout 후보는 보존 구간 밖·끝 미확정·역전된 이력을 추정하지 않는다", () => {
  const history = [[[0, "feature/alpha"], [10000, "feature/beta"]], 20000];
  const checks = [[history, 999, 5000], [history, 1000, 20001], [history, 1000, null], [history, 5000, 4000],
    [[[], 20000], 1000, 2000], [[[[10000, "feature/alpha"], [0, "feature/beta"]], 20000], 11000, 12000],
    [[[[0, "invalid branch"]], 20000], 1000, 2000]];
  const result = checks.map(([events, start, end]) => [...checkout_candidates(events, start, end)].sort());
  assert.deepEqual(result, [[], [], [], [], [], [], []]);
});

test("A→B→A turn은 기존 current에 배분하지 않고 두 후보의 완전성만 제한한다", async (t) => {
  const f = await checkoutHistoryFixture(t);
  await checkoutSession(f, "alpha", "2026-01-01T00:00:02Z", "2026-01-01T00:00:05Z");
  await checkoutSession(f, "beta", "2026-01-01T00:00:22Z", "2026-01-01T00:00:25Z");
  await checkoutSession(f, "gamma", "2026-01-01T00:01:02Z", "2026-01-01T00:01:05Z");
  await checkoutSession(f, "crossing", "2026-01-01T00:00:10Z", "2026-01-01T00:00:50Z", branches[0]);
  const { summary, contents } = await collectCheckouts(f);
  assert.deepEqual(summary.data_completeness, { false: 2, true: 1 });
  for (const content of contents) {
    assert.match(content, /sessions: 1\n      input_messages: 1/u);
    assert.match(content, /total_work_time_ms: 3000\n      concurrent_work_time_ms: 0/u);
  }
  assert.match(contents[0], /data_completeness: false/u);
  assert.match(contents[1], /data_completeness: false/u);
  assert.match(contents[2], /data_completeness: true/u);
});

test("두 대상 worktree가 섞인 turn에는 한 작업 트리의 checkout 후보를 적용하지 않는다", async (t) => {
  const f = await checkoutHistoryFixture(t);
  const linked = join(f.root, "linked");
  git(f.repository, ["worktree", "add", "-q", "-b", "feature/linked", linked]);
  await checkoutSession(f, "gamma", "2026-01-01T00:01:02Z", "2026-01-01T00:01:05Z");
  await checkoutSession(f, "mixed", "2026-01-01T00:00:10Z", "2026-01-01T00:00:50Z", null, linked);
  const { contents } = await collectCheckouts(f);
  assert.match(contents[0], /sessions: null\n      input_messages: null/u);
  assert.match(contents[1], /sessions: null\n      input_messages: null/u);
  assert.match(contents[2], /sessions: 1\n      input_messages: 1/u);
  assert.match(contents[2], /data_completeness: false/u);
});

// JSONL 중복·UTF-8 경계

const sessionBranch = "feature/session-files";

async function sessionFileFixture(t) {
  const root = await mkdtemp(join(tmpdir(), "worklog-session-files-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repository = join(root, "repository"), source = join(root, "source"), worklogs = join(root, dataRoot, "worklogs", "repository");
  await Promise.all([repository, source, worklogs].map((path) => mkdir(path, { recursive: true })));
  await mkdir(join(source, "sessions"));
  execFileSync("git", ["init", "-q", "-b", "main", repository]);
  const path = join(worklogs, "feature__session-files.md");
  const body = `# Worklog: ${sessionBranch}\n\n## 2026-01-01 작업\n\n변경을 확인했다.\n\n### 변경 사항\n\n- 값을 수정했다.\n\n### 검증 결과\n\n- 검사를 통과했다.\n`;
  await writeFile(path, body);
  return { root, repository, source, worklogs, path, body };
}

function sessionText(f, id, turns, source = "vscode") {
  const rows = [{ type: "session_meta", payload: { id, source, thread_source: "user", cwd: f.repository, git: { branch: sessionBranch } } }];
  for (const number of turns) {
    const start = 1767225600000 + number * 2000, end = start + 1000, turn = `turn-${number}`;
    rows.push(
      { type: "event_msg", timestamp: start, payload: { type: "task_started", turn_id: turn } },
      { type: "response_item", timestamp: start, payload: { type: "message", id: `input-${number}`, role: "user", content: [{ type: "input_text", text: "요청" }] } },
      { type: "event_msg", timestamp: end, payload: { type: "task_complete", turn_id: turn } },
    );
  }
  return rows.map(JSON.stringify).join("\n") + "\n";
}

function collectSessionFiles(f) {
  return spawnSync(process.execPath, [metadata,
    "--repository", f.repository, "--worklogs", f.worklogs, "--session-root", f.source], { encoding: "utf8" });
}

test("동일 JSONL 사본의 세션·입력·작업시간은 한 번만 집계한다", async (t) => {
  const f = await sessionFileFixture(t), text = sessionText(f, "same-session", [0, 1]);
  await writeFile(join(f.source, "sessions", "plain.jsonl"), text);
  await writeFile(join(f.source, "sessions", "copy.jsonl"), text);
  const result = collectSessionFiles(f);
  assert.equal(result.status, 0, result.stderr);
  const content = await readFile(f.path, "utf8");
  assert.match(content, /sessions: 1\n      input_messages: 2\n      input_message_bytes: 12/u);
  assert.match(content, /total_work_time_ms: 2000/u);
});

test("JSON 문자열의 유니코드 구분 문자는 보존하고 LF·CRLF·CR만 줄 경계로 읽는다", async (t) => {
  const f = await sessionFileFixture(t);
  const rows = sessionText(f, "unicode-lines", [0, 1]).trimEnd().split("\n").map((line) => JSON.parse(line));
  for (const row of rows) {
    if (row.payload.role === "user") row.payload.content[0].text = "앞\u2028중\u2029뒤";
  }
  rows[1].payload.padding = "x".repeat(65500);
  const text = rows.map((row, index) => JSON.stringify(row) + ["\r\n", "\r", "\n"][index % 3]).join("");
  await writeFile(join(f.source, "sessions", "unicode.jsonl"), text);
  const result = collectSessionFiles(f);
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.diagnostics.invalid_items, 0);
  assert.deepEqual(summary.data_completeness, { true: 1 });
  const content = await readFile(f.path, "utf8");
  assert.match(content, /input_messages: 2\n      input_message_bytes: 30/u);
  assert.match(content, /total_work_time_ms: 2000/u);
});

test("중복 세션의 최초 브랜치 근거는 현재 세션을 보관 세션보다 먼저 읽어 유지한다", async (t) => {
  const f = await sessionFileFixture(t), current = sessionText(f, "shared-session", [0]);
  await mkdir(join(f.source, "archived_sessions"));
  await writeFile(join(f.source, "sessions", "current.jsonl"), current);
  const archived = current.replace(`"branch":"${sessionBranch}"`, '"branch":"feature/archived"');
  assert.notEqual(archived, current);
  await writeFile(join(f.source, "archived_sessions", "archive.jsonl"), archived);
  const result = collectSessionFiles(f);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).data_completeness, { true: 1 });
  const content = await readFile(f.path, "utf8");
  assert.match(content, /sessions: 1\n      input_messages: 1\n      input_message_bytes: 6/u);
  assert.match(content, /total_work_time_ms: 1000/u);
});

test("state에 없는 22개 JSONL segment의 66턴은 원본 메타데이터로 읽고 DB·사본과 중복하지 않는다", sqliteTestOptions, async (t) => {
  const f = await sessionFileFixture(t);
  const state = new DatabaseSync(join(f.source, "state_1.sqlite"));
  const history = new DatabaseSync(join(f.source, "thread_history_1.sqlite"));
  try {
    state.exec("CREATE TABLE threads(id,cwd,source,git_branch)");
    const insert_session = state.prepare("INSERT INTO threads VALUES(?,?,?,?)");
    for (let i = 0; i < 12; i += 1) insert_session.run(`ancestor-${i}`, f.repository, "vscode", sessionBranch);
    history.exec("CREATE TABLE thread_turns(thread_id,turn_id,rollout_ordinal,status,started_at,completed_at)");
    history.exec("CREATE TABLE thread_items(thread_id,turn_id,rollout_ordinal,item_json,created_at_ms)");
    const insert_turn = history.prepare("INSERT INTO thread_turns VALUES(?,?,?,?,?,?)");
    const insert_item = history.prepare("INSERT INTO thread_items VALUES(?,?,?,?,?)");
    for (let i = 0; i < 66; i += 1) {
      const start = 1767225600000 + i * 2000, orphan = `orphan-${Math.floor(i / 3)}`, turn = `turn-${i}`;
      insert_turn.run(orphan, turn, BigInt(i), "completed", BigInt(start), BigInt(start + 1000));
      const value = { type: "userMessage", id: `input-${i}`, content: [{ type: "text", text: "요청" }] };
      insert_item.run(orphan, turn, BigInt(i), JSON.stringify(value), BigInt(start));
    }
  } finally { state.close(); history.close(); }
  for (let segment = 0; segment < 22; segment += 1) {
    const turns = Array.from({ length: 3 }, (_, offset) => segment * 3 + offset);
    const text = sessionText(f, `ancestor-${segment % 12}`, turns);
    await writeFile(join(f.source, "sessions", `orphan-${segment}.jsonl`), text);
    if (segment === 0) await writeFile(join(f.source, "sessions", "duplicate.jsonl"), text);
  }
  const result = collectSessionFiles(f);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).data_completeness, { true: 1 });
  const content = await readFile(f.path, "utf8");
  assert.match(content, /sessions: 12\n      input_messages: 66\n      input_message_bytes: 396/u);
  assert.match(content, /total_work_time_ms: 66000\n      concurrent_work_time_ms: 0/u);
  assert.equal(content.slice(content.indexOf("# Worklog:")), f.body);
});

test("손상된 .jsonl.zst 파일은 읽지 않고 일반 JSONL만 집계한다", async (t) => {
  const f = await sessionFileFixture(t);
  await writeFile(join(f.source, "sessions", "valid.jsonl"), sessionText(f, "valid", [0]));
  await writeFile(join(f.source, "sessions", "invalid.jsonl.zst"), Buffer.from([0xff, 0x00, 0x01]));
  const result = collectSessionFiles(f);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).data_completeness, { true: 1 });
  const content = await readFile(f.path, "utf8");
  assert.match(content, /sessions: 1\n      input_messages: 1\n      input_message_bytes: 6/u);
  assert.match(content, /total_work_time_ms: 1000/u);
  assert.equal(content.slice(content.indexOf("# Worklog:")), f.body);
});

test("일반 JSONL이 잘못된 UTF-8이면 기존 worklog byte를 보존한다", async (t) => {
  const f = await sessionFileFixture(t), before = await readFile(f.path);
  await writeFile(join(f.source, "sessions", "invalid.jsonl"), Buffer.from([0xff]));
  const result = collectSessionFiles(f);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /^세션 읽기 실패: 원본 메타데이터를 보존했습니다\n$/u);
  assert.deepEqual(await readFile(f.path), before);
});

// SQLite 종료·경과시간 복원

test("SQLite의 시작 시각이 없어도 종료·경과시간·항목 시각이 일치하면 입력과 작업시간을 복원한다", sqliteTestOptions, async (t) => {
  const root = await mkdtemp(join(tmpdir(), "worklog-duration-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repository = join(root, "repository"), source = join(root, "source"), worklogs = join(root, dataRoot, "worklogs", "repository");
  await Promise.all([repository, source, worklogs].map((path) => mkdir(path, { recursive: true })));
  execFileSync("git", ["init", "-q", "-b", "main", repository]);
  const body = "# Worklog: feature/duration\n\n## 2026-01-01 작업\n\n변경을 확인했다.\n\n### 변경 사항\n\n- 값을 수정했다.\n\n### 검증 결과\n\n- 검사를 통과했다.\n";
  const path = join(worklogs, "feature__duration.md");
  await writeFile(path, body);
  const state = new DatabaseSync(join(source, "state_1.sqlite"));
  const history = new DatabaseSync(join(source, "thread_history_1.sqlite"));
  try {
    state.exec("CREATE TABLE threads(id,cwd,source,git_branch)");
    state.prepare("INSERT INTO threads VALUES(?,?,?,?)").run("thread", repository, "vscode", "feature/duration");
    history.exec("CREATE TABLE thread_turns(thread_id,turn_id,rollout_ordinal,status,started_at,completed_at,duration_ms)");
    history.prepare("INSERT INTO thread_turns VALUES(?,?,?,?,?,?,?)").run("thread", "turn", 1n, "completed", null, 1767225605n, 5000n);
    history.exec("CREATE TABLE thread_items(thread_id,turn_id,rollout_ordinal,item_json,created_at_ms)");
    const insert = history.prepare("INSERT INTO thread_items VALUES(?,?,?,?,?)");
    insert.run("thread", "turn", 1n, JSON.stringify({ type: "userMessage", id: "input", content: [{ type: "text", text: "요청" }] }), 1767225600123n);
    insert.run("thread", "turn", 2n, JSON.stringify({ type: "agentMessage", text: "완료" }), 1767225605123n);
  } finally { state.close(); history.close(); }
  const result = spawnSync(process.execPath, [metadata, "--repository", repository, "--worklogs", worklogs, "--session-root", source], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).data_completeness, { true: 1 });
  const content = await readFile(path, "utf8");
  assert.match(content, /sessions: 1\n      input_messages: 1\n      input_message_bytes: 6/u);
  assert.match(content, /total_work_time_ms: 5000\n      concurrent_work_time_ms: 0\n      data_completeness: true/u);
  assert.equal(content.slice(content.indexOf("# Worklog:")), body);
});

test("잘못된 경과시간·비종료 상태·항목 경계 불일치는 시작 시각으로 추정하지 않는다", () => {
  const end = 1767225605000;
  const base = { started_at: null, completed_at: end, duration_ms: 5000, status: "completed" };
  const check = (row, range, expected) => assert.deepEqual(database_turn_bounds(row, range), expected);
  for (const duration of [null, -1, 2.5, "5000", true, NaN, Infinity, end + 1]) {
    check({ ...base, duration_ms: duration }, [end - 5000, end], [null, end]);
  }
  for (const status of ["running", "inProgress", "unknown"]) check({ ...base, status }, [end - 5000, end], [null, end]);
  for (const range of [null, [null, null], [end - 5001, end], [end - 5000, end + 1], [end, end - 1], [end - 5000.5, end]]) {
    check(base, range, [null, end]);
  }
  const legacy = { ...base, completed_at: 1767225605 };
  check(legacy, [end - 5000, end + 999], [end - 5000, end]);
  check(legacy, [end - 5000, end + 1000], [null, end]);
  check({ ...legacy, _completed_at_type: "real" }, [end - 5000, end + 1], [null, end]);
  check({ ...base, _duration_type: "real" }, [end - 5000, end], [null, end]);
  for (const status of ["completed", "interrupted", "failed"]) check({ ...base, status }, [end - 5000, end], [end - 5000, end]);
  check({ ...base, duration_ms: 0 }, [end, end], [end, end]);
  check({ ...base, started_at: end - 10000, duration_ms: -1 }, null, [end - 10000, end]);
  const without_duration = { ...base };
  delete without_duration.duration_ms;
  check(without_duration, [end - 5000, end], [null, end]);
});

// Worklog 원본 byte 보존

async function preservationFixture(t) {
  const root = await mkdtemp(join(tmpdir(), "worklog-preservation-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repository = join(root, "repository"), source = join(root, "source"), worklogs = join(root, dataRoot, "worklogs", "repository");
  for (const path of [repository, source, worklogs]) await mkdir(path, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repository]);
  return { root, repository, source, worklogs, path: join(worklogs, "main.md") };
}

test("CRLF YAML은 지표 블록만 교체하고 다른 필드와 본문 byte를 보존한다", async (t) => {
  const f = await preservationFixture(t);
  const before = "title: preserved  \r\n# existing comment\r\n";
  const after = "custom:\r\n  value: kept\r\n";
  const body = "\r\n\r\n# Worklog: main\r\n\r\n## 2026-01-01 작업\r\n\r\n본문 byte를 보존했다.  \r\n";
  await writeFile(f.path, `---\r\n${before}worklog_metrics:\r\n  obsolete: 99\r\n${after}---\r\n${body}`);
  await collectMetadata(f.repository, f.source, f.worklogs);
  const first = await readFile(f.path);
  const content = first.toString("utf8");
  assert.equal((content.match(/^worklog_metrics:/gmu) ?? []).length, 1);
  assert.doesNotMatch(content, /obsolete:/u);
  assert.ok(content.startsWith(`---\r\n${before}${after}worklog_metrics:\r\n`));
  assert.ok(first.subarray(first.indexOf(Buffer.from("---\r\n"), 5) + 5).equals(Buffer.from(body)));
  await collectMetadata(f.repository, f.source, f.worklogs);
  assert.deepEqual(await readFile(f.path), first);
});

test("유효하지 않은 UTF-8 worklog는 모든 원본 byte를 보존하고 일반 오류만 출력한다", async (t) => {
  const f = await preservationFixture(t);
  const normal = Buffer.from("# Worklog: main\n\n## 2026-01-01 작업\n\n원문 보존\n");
  const invalid = Buffer.concat([Buffer.from("# Worklog: other\n\n## 2026-01-01 작업\n\n"), Buffer.from([0xff]), Buffer.from("\n")]);
  const invalidPath = join(f.worklogs, "other.md");
  await writeFile(f.path, normal);
  await writeFile(invalidPath, invalid);
  const result = spawnSync(process.execPath, [metadata, "--repository", f.repository, "--worklogs", f.worklogs, "--session-root", f.source], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /worklog UTF-8 해독 실패: 원본 내용을 보존했습니다/u);
  assert.ok(!result.stderr.includes(f.root));
  assert.deepEqual(await readFile(f.path), normal);
  assert.deepEqual(await readFile(invalidPath), invalid);
});

// Git 작업 트리와 경로 귀속

const scopeBody = `# Worklog: ${branch}\n\n## 2026-01-01 작업\n\n경계를 확인했다.\n\n### 변경 사항\n\n- 경계를 수정했다.\n\n### 검증 결과\n\n- 기록을 대조했다.\n`;



async function scopeFixture(t) {
  const root = await mkdtemp(join(tmpdir(), "worklog-metadata-scope-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repository = join(root, "product-api-v2"), sessions = join(root, "source");
  const worklogs = join(root, dataRoot, "worklogs", "product-api-v2");
  await mkdir(repository);
  await mkdir(join(sessions, "sessions"), { recursive: true });
  await mkdir(worklogs, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repository]);
  git(repository, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "--allow-empty", "-m", "fixture"], "2025-12-31T23:59:50Z");
  git(repository, ["switch", "-c", branch], "2026-01-01T00:00:00Z");
  git(repository, ["switch", "main"], "2026-01-01T00:00:20Z");
  const path = join(worklogs, "feature__example.md");
  await writeFile(path, scopeBody);
  return { root, repository, sessions, worklogs, path };
}

async function collectWithFileChange(f, changedPath, includeTarget = true) {
  const rows = [
    { type: "session_meta", payload: { id: "scope-session", cwd: f.root, source: "vscode" } },
    row("event_msg", "2026-01-01T00:00:02Z", { type: "task_started", turn_id: "scope-turn" }),
    row("response_item", "2026-01-01T00:00:02Z", { type: "message", id: "scope-input", role: "user", content: [{ type: "input_text", text: "작업" }] }),
    ...(includeTarget ? [row("event_msg", "2026-01-01T00:00:03Z", { type: "item_completed", item: { type: "CommandExecution", command: "pwd", cwd: f.repository, exitCode: 0, aggregatedOutput: f.repository } })] : []),
    row("event_msg", "2026-01-01T00:00:04Z", { type: "item_completed", item: { type: "FileChange", status: "completed", changes: [{ path: changedPath, kind: { type: "add" }, diff: "fixture" }] } }),
    row("event_msg", "2026-01-01T00:00:05Z", { type: "task_complete", turn_id: "scope-turn" }),
  ];
  await writeFile(join(f.sessions, "sessions", "scope.jsonl"), rows.map(JSON.stringify).join("\n"));
  const result = spawnSync(process.execPath, [metadata, "--repository", f.repository, "--worklogs", f.worklogs, "--session-root", f.sessions], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return { summary: JSON.parse(result.stdout), content: await readFile(f.path, "utf8") };
}

test("Git 밖 임시 파일은 대상 저장소의 안정된 checkout 귀속을 막지 않는다", async (t) => {
  const f = await scopeFixture(t);
  const temporaryFile = join(f.root, "temporary-check.mjs");
  await writeFile(temporaryFile, "export const value = 1;\n");
  const { content, summary } = await collectWithFileChange(f, temporaryFile);
  assert.deepEqual(summary.data_completeness, { true: 1 });
  assert.match(content, /sessions: 1\n      input_messages: 1/u);
  assert.match(content, /total_work_time_ms: 3000\n      concurrent_work_time_ms: 0/u);
  assert.equal(content.slice(content.indexOf("# Worklog:")), scopeBody);
});

test("다른 저장소를 함께 수정해도 확인된 대상 worktree의 안정된 checkout으로 귀속한다", async (t) => {
  const f = await scopeFixture(t);
  const foreign = join(f.root, "foreign-repository");
  await mkdir(foreign);
  execFileSync("git", ["init", "-q", "-b", "main", foreign]);
  const file = join(foreign, "source.mjs");
  await writeFile(file, "export const value = 1;\n");
  const { content, summary } = await collectWithFileChange(f, file);
  assert.deepEqual(summary.data_completeness, { true: 1 });
  assert.match(content, /sessions: 1\n      input_messages: 1/u);
  assert.match(content, /total_work_time_ms: 3000\n      concurrent_work_time_ms: 0/u);
});

test("다른 저장소의 변경만 있는 turn에는 대상 원본의 checkout을 적용하지 않는다", async (t) => {
  const f = await scopeFixture(t);
  const foreign = join(f.root, "foreign-repository");
  await mkdir(foreign);
  execFileSync("git", ["init", "-q", "-b", "feature/foreign", foreign]);
  const file = join(foreign, "source.mjs");
  await writeFile(file, "export const value = 1;\n");
  const { content, summary } = await collectWithFileChange(f, file, false);
  assert.deepEqual(summary.data_completeness, { null: 1 });
  assert.match(content, /sessions: null\n      input_messages: null/u);
});

test("상대 명령 workdir는 metadata 실행 위치와 관계없이 기록된 세션 경로를 기준으로 귀속한다", async (t) => {
  const f = await scopeFixture(t);
  const rows = [
    { type: "session_meta", payload: { id: "relative-session", cwd: f.root, source: "vscode" } },
    row("event_msg", "2026-01-01T00:00:02Z", { type: "task_started", turn_id: "relative-turn" }),
    row("response_item", "2026-01-01T00:00:02Z", { type: "message", id: "relative-input", role: "user", content: [{ type: "input_text", text: "작업" }] }),
    row("response_item", "2026-01-01T00:00:03Z", { type: "custom_tool_call", name: "functions.exec", call_id: "relative-command", input: 'text(await tools.exec_command({cmd:"git branch --show-current",workdir:"product-api-v2"}))' }),
    row("response_item", "2026-01-01T00:00:04Z", { type: "custom_tool_call_output", call_id: "relative-command", output: JSON.stringify({ output: `${branch}\n`, exit_code: 0 }) }),
    row("event_msg", "2026-01-01T00:00:05Z", { type: "task_complete", turn_id: "relative-turn" }),
  ];
  await writeFile(join(f.sessions, "sessions", "relative.jsonl"), rows.map(JSON.stringify).join("\n"));
  const results = [];
  for (const cwd of [f.root, fileURLToPath(new URL("../..", import.meta.url))]) {
    const result = spawnSync(process.execPath, [metadata, "--repository", f.repository, "--worklogs", f.worklogs, "--session-root", f.sessions], { cwd, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    results.push({ summary: JSON.parse(result.stdout), content: await readFile(f.path, "utf8") });
  }
  assert.deepEqual(results[1], results[0]);
  assert.deepEqual(results[0].summary.data_completeness, { true: 1 });
  assert.match(results[0].content, /sessions: 1\n      input_messages: 1\n      input_message_bytes: 6/u);
  assert.match(results[0].content, /total_work_time_ms: 3000\n      concurrent_work_time_ms: 0/u);
  assert.equal(results[0].content.slice(results[0].content.indexOf("# Worklog:")), scopeBody);
});

test("사라진 worktree 경로는 현재 Git 작업 트리의 증거를 만들지 않는다", async (t) => {
  const f = await scopeFixture(t);
  const removed = join(f.root, "removed-worktree");
  git(f.repository, ["worktree", "add", "-q", "-b", "feature/removed", removed]);
  git(f.repository, ["worktree", "remove", removed]);
  const turn = new_turn("fixture");
  mark_paths(turn, [join(removed, "source.mjs")], f.repository);
  const result = { worktrees: turn.worktrees.size, foreign: turn.foreign_worktree };
  assert.deepEqual(result, { worktrees: 0, foreign: false });
});

test("심볼릭 링크 다음의 상위 경로와 존재하지 않는 파일도 실제 Git 경계로 확인한다", async (t) => {
  const f = await scopeFixture(t);
  const foreign = join(f.root, "foreign-repository");
  await mkdir(join(foreign, "nested"), { recursive: true });
  git(foreign, ["init", "-q", "-b", "main"]);
  await symlink(join(foreign, "nested"), join(f.repository, "foreign-link"), "junction");
  await symlink(join(foreign, "missing"), join(f.repository, "broken-link"), "junction");
  for (const path of [`${f.repository}/foreign-link/../source.mjs`, `${f.repository}/broken-link/source.mjs`]) {
    assert.equal(in_repository(path, f.repository), false);
    const turn = new_turn("symlink-boundary");
    mark_paths(turn, [path], f.repository);
    assert.equal(turn.worktrees.size, 0);
    assert.equal(turn.foreign_worktree, true);
  }
  for (const path of ["foreign-link/../source.mjs", "broken-link/source.mjs"]) {
    assert.deepEqual(command_scope(`cd ${path}`, f.repository, f.repository), new Set([false]));
    const turn = new_turn("relative-symlink-boundary");
    const [scoped, branches] = file_evidence({ status: "completed", changes: [{ path }] }, f.repository, f.repository, new Map(), f.worklogs, turn);
    assert.equal(scoped, false);
    assert.equal(branches.size, 0);
    assert.equal(turn.worktrees.size, 0);
    assert.equal(turn.foreign_worktree, true);
  }
});
