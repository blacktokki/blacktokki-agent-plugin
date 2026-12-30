import assert from "node:assert/strict";
import { createInterface } from "node:readline";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { gitEnvironment } from "../lib/repositories.mjs";

const root = resolve(import.meta.dirname, "../..");
const read = (file) => readFileSync(join(root, file), "utf8");
const manifest = JSON.parse(read("plugin.json"));

test("설치 도구와 에이전트가 같은 이름과 경로로 플러그인을 찾는다", () => {
  const cli = JSON.parse(read("marketplace.json"));
  const catalog = JSON.parse(read(".agents/plugins/marketplace.json"));
  assert.equal(cli.name, catalog.name);
  assert.ok(read("README.md").includes("`" + manifest.name + "@" + cli.name + "`"));
  assert.deepEqual(cli.plugins, [{ name: manifest.name, source: "./" }]);
  assert.equal(catalog.plugins[0].name, manifest.name);
  assert.deepEqual(catalog.plugins[0].source, { source: "local", path: cli.plugins[0].source });
});

test("일반 세션에는 사용자 단위 설치 명령 하나만 제공한다", () => {
  const start = read("README.md").replaceAll("\r\n", "\n").split("## 일반적인 작업 흐름")[0];
  const source = "blacktokki/" + manifest.name;
  assert.equal(manifest.repository, "https://github.com/" + source);
  assert.deepEqual(start.split("\n").filter((line) => line.startsWith("npx ")), [
    "npx plugins add " + source + " --target codex",
  ]);
  assert.doesNotMatch(start, /--session-config|thread\/start|--install|giget/u);
  assert.match(read("AGENTS.md"), /ensure-skills\.mjs" REPOSITORY --workspace WORKSPACE/u);
});

function fixture(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "plugin-archive-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const source = join(base, "source"), project = join(base, "project");
  const installed = join(base, "distribution");
  const env = gitEnvironment();
  const git = (...args) => execFileSync("git", args, { cwd: base, env, stdio: "pipe" });
  git("init", "-q", source);
  git("init", "-q", "-b", "main", project);
  // 로컬 기록이나 내려받은 외부 스킬을 임시 Git 원본에 복사하지 않는다.
  const names = ["commit-title", "make-weekly-summary", "open-code-review-custom", "review-work-approach"];
  for (const path of [".gitattributes", ".agents/plugins/marketplace.json", ".github", "AGENTS.md", "README.md", "docs/decisions", "evals",
    "marketplace.json", "plugin.json", "mcp.json", "package.json", "package-lock.json", "scripts", "rules", ...names.map((name) => "skills/" + name)]) {
    cpSync(join(root, path), join(source, path), { recursive: true });
  }
  const data = join(source, ".agents/plugins", manifest.name, "data");
  for (const folder of ["worklogs", "metric"]) {
    mkdirSync(join(data, folder), { recursive: true });
    writeFileSync(join(data, folder, "private.txt"), "local");
  }
  git("-C", source, "add", "--force", ".");
  const tree = git("-C", source, "write-tree").toString().trim();
  const input = git("-C", source, "archive", "--format=tar", tree);
  mkdirSync(installed, { recursive: true });
  execFileSync("tar", ["-xf", "-"], { cwd: installed, input });
  delete env.BLACKTOKKI_WORKSPACE;
  return { source, project, installed, base, names, env };
}

test("압축본은 개발 파일을 제외하고 기록 명령은 설치 경로와 작업공간을 분리한다", (t) => {
  const { installed, project, names, env } = fixture(t);
  for (const path of [".github", "AGENTS.md", "README.md", "evals", "scripts/__tests__",
    "package.json", "package-lock.json", "scripts/lib/evaluation-case.mjs", "scripts/check-public-files.mjs", "scripts/evaluate-harness.mjs"]) {
    assert.equal(existsSync(join(installed, path)), false, path);
  }
  assert.deepEqual(readdirSync(join(installed, "skills")).sort(), names);
  for (const name of names) {
    const skill = join(installed, "skills", name);
    const body = readFileSync(join(skill, "SKILL.md"), "utf8");
    for (const [, path] of body.matchAll(/\]\(([^)#]+\.md)(?:#[^)]*)?\)/gu)) {
      assert.ok(existsSync(resolve(skill, path)), path);
    }
  }
  for (const path of ["plugin.json", ".agents/plugins/marketplace.json", "mcp.json",
    "marketplace.json", "scripts/ensure-skills.mjs", "scripts/worklog-mcp.mjs", "scripts/lib/project-skills.mjs",
    "scripts/snapshot-repository.mjs", "skills/open-code-review-custom/scripts/review-context.mjs", "rules/external-skills.json"]) {
    assert.ok(existsSync(join(installed, path)), path);
  }
  const output = execFileSync(process.execPath, [join(installed, "scripts/worklog.mjs"), "path", "."],
    { cwd: project, env, encoding: "utf8" });
  assert.equal(JSON.parse(output).repository, "project");
  assert.equal(JSON.parse(output).path, join(project, ".agents/plugins", manifest.name, "data/worklogs/project/main.md"));
  const result = execFileSync(process.execPath, [join(installed, "scripts/worklog.mjs"), "metadata", "."],
    { cwd: project, env, encoding: "utf8" });
  assert.equal(JSON.parse(result).files, 0);
  const context = execFileSync(process.execPath, [
    join(installed, "skills/open-code-review-custom/scripts/review-context.mjs"), project, "--workspace", project,
  ], { cwd: installed, env, encoding: "utf8" });
  assert.deepEqual(JSON.parse(context), { report: null, relatedSources: null, records: {} });
  assert.equal(existsSync(join(project, ".agents")), false);
  assert.deepEqual(readdirSync(join(installed, "skills")).sort(), names);
  assert.equal(existsSync(join(installed, ".agents/plugins", manifest.name, "data")), false);
});

test("임시 사용자 설치본의 스킬과 작업 기록 MCP를 개발 원본과 별도 저장소에서 확인한다", async (t) => {
  if (!process.env.PLUGIN_TEST_HOST) return t.skip("PLUGIN_TEST_HOST 미지정");
  const { source, project, installed, base, names, env } = fixture(t);
  const home = join(base, "profile");
  const profile = join(home, ".codex");
  mkdirSync(profile, { recursive: true });
  Object.assign(env, { HOME: home, USERPROFILE: home, CODEX_HOME: profile, XDG_CONFIG_HOME: join(home, ".config") });
  const cwds = [source, project];
  writeFileSync(join(profile, "config.toml"), cwds.map((cwd) =>
    `[projects.${JSON.stringify(cwd)}]\ntrust_level = "trusted"\n`).join(""));
  execFileSync("npx", ["--yes", "plugins@1.3.10", "add", installed, "--target", "codex", "--yes"],
    { cwd: base, env, timeout: 90000 });
  const market = JSON.parse(read("marketplace.json")).name;
  const pluginId = manifest.name + "@" + market;
  const cache = join(profile, "plugins/cache", market, manifest.name, manifest.version);
  for (const path of [".git", ".agents/skills", ".agents/plugins/blacktokki-agent-plugin/data", "scripts/__tests__"]) {
    assert.equal(existsSync(join(cache, path)), false, path);
  }
  const host = spawn(process.env.PLUGIN_TEST_HOST, ["--no-daemon", "app-server"],
    { cwd: source, env, stdio: ["pipe", "pipe", "inherit"] });
  const timer = setTimeout(() => host.kill(), 20000);
  const send = (id, method, params) => host.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  const pending = new Set([2, 3]);
  try {
    send(1, "initialize", { clientInfo: { name: "distribution-test", version: "1.0.0" }, capabilities: { experimentalApi: true } });
    for await (const line of createInterface({ input: host.stdout })) {
      const { id, result, error } = JSON.parse(line);
      if (!id) continue;
      assert.ifError(error);
      if (id === 1) {
        send(undefined, "initialized", {});
        send(2, "skills/list", { cwds, forceReload: true });
        send(3, "hooks/list", { cwds });
        continue;
      }
      if (!pending.delete(id)) continue;
      assert.deepEqual(result.data.map((row) => row.cwd).sort(), [...cwds].sort());
      for (const row of result.data) {
        if (id === 2) {
          const skills = row.skills.filter((skill) => skill.enabled && names.includes(skill.name.split(":").at(-1)));
          assert.deepEqual(skills.map((skill) => skill.name).sort(), names.map((name) => manifest.name + ":" + name));
          for (const skill of skills) {
            assert.equal(skill.pluginId, pluginId);
            assert.equal(skill.path, join(cache, "skills", skill.name.split(":").at(-1), "SKILL.md"));
            assert.equal(readFileSync(skill.path, "utf8"), read(join("skills", skill.name.split(":").at(-1), "SKILL.md")));
          }
        } else {
          const hooks = row.hooks.filter((hook) => hook.pluginId === pluginId && hook.enabled);
          assert.deepEqual(hooks, []);
        }
      }
      if (!pending.size) break;
    }
    assert.equal(pending.size, 0, "호스트 응답 누락");
    for (const cwd of cwds) {
      const prompt = execFileSync(process.env.PLUGIN_TEST_HOST, ["--no-daemon", "debug", "prompt-input", "소스 수정"],
        { cwd, env, encoding: "utf8", timeout: 20000 });
      const messages = JSON.parse(prompt).filter((msg) => msg.role === "developer");
      const instructions = JSON.stringify(messages);
      assert.match(instructions, /mcp__write_worklog: [^"]*구현 전[^"]*worklog_path[^"]*worklog_check/u);
      assert.doesNotMatch(instructions, /worklog_validate/u);
      assert.equal(existsSync(join(cwd, ".agents/skills")), false);
      assert.equal(existsSync(join(cwd, ".codex/config.toml")), false);
    }
    assert.equal(existsSync(join(project, ".agents/plugins")), false);
  } finally {
    clearTimeout(timer);
    host.stdin.end();
    host.kill();
  }
});
