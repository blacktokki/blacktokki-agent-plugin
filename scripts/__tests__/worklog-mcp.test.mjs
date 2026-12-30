import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { gitEnvironment } from "../lib/repositories.mjs";
import { WORKLOG_DIRECTION_GUIDANCE } from "../worklog.mjs";

const plugin = resolve(import.meta.dirname, "../..");
const init = { method: "initialize", params: {
  protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" },
} };
const notify = { method: "notifications/initialized" };
const call = (name, args) => ({ method: "tools/call", params: { name, arguments: args } });

function session(...requests) {
  const { mcpServers } = JSON.parse(readFileSync(join(plugin, "mcp.json"), "utf8"));
  assert.deepEqual(Object.keys(mcpServers), ["write-worklog"]);
  const server = mcpServers["write-worklog"];
  assert.equal(server.type, "stdio");
  assert.equal(server.command, "node");
  const input = requests.map((request, i) => typeof request === "string" ? request :
    JSON.stringify({ jsonrpc: "2.0", id: request === notify ? undefined : i, ...request })).join("\n") + "\n";
  const result = spawnSync(process.execPath, server.args, {
    cwd: resolve(plugin, server.cwd), input, encoding: "utf8", timeout: 15000,
    env: { ...gitEnvironment(), BLACKTOKKI_WORKSPACE: join(plugin, "wrong-workspace") },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  return result.stdout.trim().split("\n").map((line) => JSON.parse(line));
}

function fixture(t) {
  const workspace = realpathSync(mkdtempSync(join(tmpdir(), "worklog mcp ")));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  const repository = "sample project";
  const root = join(workspace, repository);
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { env: gitEnvironment(), stdio: "pipe" });
  mkdirSync(root);
  git("init", "-q", "-b", "feature/log");
  return { workspace, repository, root, git };
}

function tool(name, args, failed = false) {
  const [, response] = session(init, notify, call(name, args));
  assert.equal(response.id, 2);
  assert.equal(Boolean(response.result.isError), failed, response.result.content[0].text);
  return failed ? response.result.content[0].text : JSON.parse(response.result.content[0].text);
}

test("초기 지침과 도구 목록은 경로 조회와 통합 검사만 제공한다", () => {
  const [start, list, pong] = session(init, notify, { method: "tools/list" }, { method: "ping", id: "p" });
  assert.equal(start.id, 0);
  assert.equal(start.result.serverInfo.name, "write-worklog");
  assert.equal(start.result.protocolVersion, init.params.protocolVersion);
  assert.deepEqual(start.result.capabilities, { tools: {} });
  assert.ok(start.result.instructions.length <= 250);
  assert.match(start.result.instructions, /구현 전.*재사용.*반복.*worklog_path.*반례.*물으세요/u);
  assert.match(start.result.instructions, /소스.*worklog_path.*worklog_check/u);
  assert.doesNotMatch(start.result.instructions, /worklog_validate/u);
  assert.deepEqual(list.result.tools.map((t) => t.name), ["worklog_path", "worklog_check"]);
  for (const t of list.result.tools) {
    assert.equal(t.annotations.readOnlyHint, true);
    assert.equal(t.inputSchema.additionalProperties, false);
    assert.ok(t.inputSchema.required.includes("workspace"));
  }
  assert.deepEqual(pong, { jsonrpc: "2.0", id: "p", result: {} });
});

test("형식 오류와 지원하지 않는 메서드나 도구를 거절한 후 다음 요청을 처리한다", () => {
  const results = session("{", { method: "ping", id: null }, { method: "tools/list" },
    { ...init, params: { ...init.params, protocolVersion: "future" } }, notify,
    { method: "files/write" }, call("metadata", {}), call("worklog_path", {}),
    call("worklog_check", { workspace: "." }), call("worklog_path", { workspace: plugin, branch: "other" }),
    call("worklog_check", { workspace: plugin, repository: 1 }), call("worklog_validate", { workspace: plugin }),
    { method: "ping" });
  assert.deepEqual(results.map((r) => r.error?.code ?? "ok"),
    [-32700, -32600, -32600, "ok", -32601, -32602, -32602, -32602, -32602, -32602, -32602, "ok"]);
  assert.equal(results[3].result.protocolVersion, "2025-11-25");
});

test("상위 작업공간의 경로와 양식을 제공하고 에이전트가 작성한 뒤 CLI와 같은 검사를 수행한다", (t) => {
  const { workspace, repository, root, git } = fixture(t);
  const args = { workspace, repository };
  const target = tool("worklog_path", args);
  assert.deepEqual(target.unprotectedPaths, []);
  const cli = (cmd) => JSON.parse(execFileSync(process.execPath,
    [join(plugin, "scripts/worklog.mjs"), cmd, root, "--workspace", workspace], { env: gitEnvironment() }));
  assert.equal(target.path, cli("path").path);
  assert.equal(target.header, "# Worklog: feature/log");
  assert.match(target.entryTemplate, /^## YYYY-MM-DD /u);
  assert.match(target.entryTemplate, /### 변경 사항.*`.+`.*### 검증 결과/su);
  assert.doesNotMatch(target.entryTemplate, /### 개발 방향/u);
  assert.ok(target.guidance.includes(WORKLOG_DIRECTION_GUIDANCE));
  assert.match(target.guidance, /### 개발 방향.*질문.*사용자.*범위/u);
  assert.match(target.guidance, /링크.*표시명만으로.*구별/u);
  assert.match(target.guidance, /다른 기록.*원문.*수식어.*평문/u);
  assert.equal(cli("check").status, "SKIPPED");
  assert.match(tool("worklog_check", args, true), /ENOENT|기록/u);
  assert.equal(existsSync(join(workspace, ".agents")), false);
  assert.equal(existsSync(join(root, ".agents")), false);
  assert.equal(existsSync(join(workspace, ".gitignore")), false);
  writeFileSync(join(root, "example.js"), "export const value = 1;\n");
  git("add", "example.js");
  mkdirSync(dirname(target.path), { recursive: true });
  const body = target.header + "\n\n## 2026-12-29 예시 수정\n\n상수를 추가했다.\n\n" +
    "### 변경 사항\n\n- `other.js`를 수정했다.\n\n### 검증 결과\n\n- 테스트 통과\n";
  writeFileSync(target.path, body);
  assert.equal(cli("validate").status, "OK");
  assert.match(tool("worklog_check", args, true), /example\.js/u);
  assert.equal(readFileSync(target.path, "utf8"), body);
  writeFileSync(target.path, body.replace("other.js", "example.js"));
  assert.deepEqual(tool("worklog_check", { workspace, repository: root }), { ...cli("validate"), ...cli("check") });
  writeFileSync(join(root, "pending.js"), "");
  assert.match(tool("worklog_check", args, true), /pending\.js/u);
  assert.equal(existsSync(join(dirname(dirname(dirname(target.path))), "metric")), false);
});

test("개발 방향에 언급한 경로는 실제 변경 사항을 대신하지 않는다", (t) => {
  const { workspace, repository, root } = fixture(t);
  const args = { workspace, repository };
  const { header, path } = tool("worklog_path", args);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(join(root, "price.js"), "export const price = 10;\n");
  const decision = [
    header, "## 2026-12-30 가격 계산", "가격 계산을 분리했다.",
    "### 개발 방향", "- `price.js`에서 기본 가격을 공유할지 물었다. 사용자는 이번 할인 계산만 분리하기로 했다.",
  ].join("\n\n");
  writeFileSync(path, decision);
  assert.match(tool("worklog_check", args, true), /변경 사항 절/u);
  const entry = decision + "\n\n### 변경 사항\n\n- `other.js` 수정\n\n### 검증 결과\n\n- 계산 확인\n";
  writeFileSync(path, entry);
  assert.match(tool("worklog_check", args, true), /price\.js/u);
  writeFileSync(path, entry.replace("other.js", "price.js"));
  assert.deepEqual(tool("worklog_check", args).changedFiles, ["price.js"]);
});

test("형제 저장소의 기록과 지표는 상위에 해당 원본의 실제 기록 폴더가 있을 때만 함께 전환한다", (t) => {
  const { workspace, repository, root } = fixture(t);
  const sibling = join(workspace, "projects");
  mkdirSync(sibling);
  const args = { workspace: sibling, repository: root };
  const data = ".agents/plugins/blacktokki-agent-plugin/data";
  const logs = join(workspace, data, "worklogs");
  mkdirSync(join(logs, "other"), { recursive: true });
  assert.equal(tool("worklog_path", args).path, join(sibling, data, "worklogs", repository, "feature__log.md"));
  mkdirSync(join(logs, repository));
  const metric = join(workspace, data, "metric");
  execFileSync("git", ["init", "-q", metric]);
  const target = tool("worklog_path", args);
  assert.equal(target.path, join(logs, repository, "feature__log.md"));
  assert.deepEqual(target.unprotectedPaths, [metric]);
  assert.equal(existsSync(join(sibling, ".agents")), false);
});

test("MCP는 하위 작업공간의 기록과 통합 지표 제외 여부를 쓰기 없이 각각 확인한다", (t) => {
  const { root } = fixture(t);
  const workspace = join(root, "app");
  mkdirSync(workspace);
  const data = ".agents/plugins/blacktokki-agent-plugin/data";
  const query = () => tool("worklog_path", { workspace });
  const first = query();
  assert.deepEqual(first.unprotectedPaths, [join(workspace, data, "worklogs"), join(workspace, data, "metric")]);
  assert.match(first.guidance, /worklogs.*metric.*git check-ignore/u);
  assert.equal(existsSync(join(root, ".gitignore")), false);
  const ignore = join(workspace, ".gitignore");
  const logs = "/" + data + "/worklogs/\n";
  writeFileSync(ignore, logs);
  assert.deepEqual(query().unprotectedPaths, [join(workspace, data, "metric")]);
  assert.equal(readFileSync(ignore, "utf8"), logs);
  writeFileSync(ignore, logs + "/" + data + "/metric/\n");
  assert.deepEqual(query().unprotectedPaths, []);
  assert.equal(existsSync(join(workspace, ".agents")), false);
});

test("MCP는 생성 전에도 현재 브랜치의 Markdown과 JSON을 다시 포함한 규칙을 구분한다", (t) => {
  const { root, repository } = fixture(t);
  const data = ".agents/plugins/blacktokki-agent-plugin/data";
  const logs = join(root, data, "worklogs");
  const metric = join(root, data, "metric");
  const rules = [
    `/${data}/worklogs/*`, `!/${data}/worklogs/${repository}/`, `/${data}/worklogs/${repository}/*`,
    `/${data}/metric/*`, `!/${data}/metric/other.json`,
  ];
  const markdown = `!/${data}/worklogs/${repository}/feature__log.md`;
  const json = `!/${data}/metric/feature__log.json`;
  const query = (...extra) => {
    writeFileSync(join(root, ".gitignore"), [...rules, ...extra].join("\n") + "\n");
    return tool("worklog_path", { workspace: root }).unprotectedPaths;
  };
  assert.deepEqual(query(markdown, json), [logs, metric]);
  assert.deepEqual(query(markdown), [logs]);
  assert.deepEqual(query(json), [metric]);
  assert.deepEqual(query(), []);
  assert.equal(existsSync(join(root, ".agents")), false);
});

test("MCP는 상위 저장소의 제외 규칙과 별개로 중첩 Git 저장소에서 실제 데이터 경로를 검사한다", (t) => {
  const { root } = fixture(t);
  writeFileSync(join(root, ".gitignore"), "/.agents/\n");
  const agents = join(root, ".agents");
  const data = "plugins/blacktokki-agent-plugin/data";
  const logs = join(agents, data, "worklogs");
  const metric = join(agents, data, "metric");
  const git = (...args) => execFileSync("git", ["-C", agents, ...args], { env: gitEnvironment(), stdio: "pipe" });
  mkdirSync(agents);
  git("init", "-q");
  const query = () => tool("worklog_path", { workspace: root });
  assert.deepEqual(query().unprotectedPaths, [logs, metric]);
  assert.equal(existsSync(join(agents, "plugins")), false);
  writeFileSync(join(agents, ".gitignore"), "/" + data + "/worklogs/\n");
  assert.deepEqual(query().unprotectedPaths, [metric]);
  writeFileSync(join(agents, ".gitignore"), "/" + data + "/\n");
  assert.deepEqual(query().unprotectedPaths, []);
  mkdirSync(metric, { recursive: true });
  writeFileSync(join(metric, "main.json"), "{}\n");
  git("add", "-f", "--", data + "/metric/main.json");
  assert.deepEqual(query().unprotectedPaths, [metric]);
});

test("중첩 Git 저장소에서 제외해도 상위 인덱스에 남은 지표를 감지한다", (t) => {
  const { root, git } = fixture(t);
  const agents = join(root, ".agents");
  const data = "plugins/blacktokki-agent-plugin/data";
  const metric = join(agents, data, "metric");
  mkdirSync(metric, { recursive: true });
  writeFileSync(join(metric, "main.json"), "{}\n");
  git("add", "-f", "--", ".agents/" + data + "/metric/main.json");
  writeFileSync(join(root, ".gitignore"), "/.agents/\n");
  git("-C", agents, "init", "-q");
  writeFileSync(join(agents, ".gitignore"), "/" + data + "/\n");
  assert.deepEqual(tool("worklog_path", { workspace: root }).unprotectedPaths, [metric]);
});

test("미커밋 소스가 없어도 MCP는 기록과 링크를 검사하고 CLI check는 건너뛴다", (t) => {
  const { workspace, repository, root } = fixture(t);
  const args = { workspace, repository };
  const target = tool("worklog_path", args);
  mkdirSync(dirname(target.path), { recursive: true });
  const entry = target.header + "\n\n## 2026-12-29 안내 수정\n\n자료를 정리했다.\n\n" +
    "### 변경 사항\n\n- `README.md`에 안내를 추가했다.\n\n### 검증 결과\n\n- [안내](guide.md) 확인\n";
  writeFileSync(target.path, entry);
  assert.match(tool("worklog_check", args, true), /ENOENT|링크/u);
  writeFileSync(join(dirname(target.path), "guide.md"), "# 안내\n");
  assert.deepEqual(tool("worklog_check", args), { status: "OK", repository, branch: target.branch,
    path: target.path, entries: 1, links: 1, changedFiles: [] });
  const result = execFileSync(process.execPath, [join(plugin, "scripts/worklog.mjs"), "check", root, "--workspace", workspace],
    { env: gitEnvironment() });
  assert.equal(JSON.parse(result).reason, "NO_UNCOMMITTED_SOURCE_CHANGES");
  assert.equal(readFileSync(target.path, "utf8"), entry);
});

test("단일 저장소, 작업 트리 밖과 detached HEAD를 구분하고 잘못된 기록은 수정하지 않는다", (t) => {
  const { workspace, root, git } = fixture(t);
  assert.match(tool("worklog_path", { workspace }, true), /Git/u);
  const { path } = tool("worklog_path", { workspace: root });
  assert.equal(path, join(root, ".agents/plugins/blacktokki-agent-plugin/data/worklogs/sample project/feature__log.md"));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "invalid\n");
  assert.match(tool("worklog_check", { workspace: root }, true), /H1/u);
  assert.equal(readFileSync(path, "utf8"), "invalid\n");
  git("-c", "user.name=Test", "-c", "user.email=test", "commit", "--allow-empty", "-m", "init");
  git("checkout", "--detach", "-q");
  assert.match(tool("worklog_path", { workspace: root }, true), /detached HEAD/u);
});
