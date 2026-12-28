import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync,
  symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import test from "node:test";
import { gitEnvironment } from "../lib/repositories.mjs";

const source = resolve(import.meta.dirname, "../..");
const name = "blacktokki-agent-plugin";
const relative = ".agents/plugins/" + name;
const read = (path) => readFileSync(path, "utf8");

// 실제 사용자 설정과 네트워크를 사용하지 않는다. 호스트 요청과 실행 인수도 검사한다.
function fixture(t, { workspace = false } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "plugin-install-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "project one"), other = join(base, "other"), home = join(base, "home");
  const plugin = join(root, relative), catalog = join(root, ".agents/plugins/marketplace.json");
  const env = { ...gitEnvironment(), PATH: base + delimiter + process.env.PATH,
    HOME: home, CODEX_HOME: join(home, ".codex"), npm_config_offline: "true", GIT_ALLOW_PROTOCOL: "file" };
  if (workspace) mkdirSync(root);
  for (const dir of workspace ? [other] : [root, other]) execFileSync("git", ["init", "-q", "-b", "main", dir], { env });
  mkdirSync(home);
  for (const path of ["plugin.json", ".agents/plugins/marketplace.json", "hooks/hooks.json",
    "scripts/project-plugin.mjs", "scripts/ensure-skills.mjs", "scripts/lib/repositories.mjs",
    "scripts/lib/project-data.mjs", "rules/external-skills.json", "docs/decisions",
    "skills/review-work-approach", "skills/open-code-review-custom", "skills/make-weekly-summary"]) {
    cpSync(join(source, path), join(plugin, path), { recursive: true });
  }
  delete env.BLACKTOKKI_WORKSPACE;
  const log = join(base, "calls");
  writeFileSync(join(base, "npx"), String.raw`#!/usr/bin/env node
const fs = require("node:fs"), args = process.argv.slice(2);
const path = require("node:path");
const staging = path.resolve(args.find(s=>s.includes(".source=")).split("=")[1]);
const file = path.join(staging, ".agents/plugins/marketplace.json");
const catalog = require(file);
if (fs.existsSync(path.join(staging, "docs/worklogs")) || fs.readdirSync(path.join(staging,"skills")).length !== 3) process.exit(4);
const name = "blacktokki-agent-plugin", id = name + "@" + catalog.name;
const entry = { id, installed: true, enabled: true, localVersion: require("./version.json"),
  source: { path: staging } };
fs.appendFileSync(__dirname + "/calls", JSON.stringify({ args, cwd: process.cwd(), workspace: process.env.BLACKTOKKI_WORKSPACE }) + "\n");
if (args.at(-1) !== "app-server") process.exit(0);
const input = require("node:readline").createInterface({ input: process.stdin });
input.on("line", (text) => {
  const msg = JSON.parse(text);
  let result = {};
  switch (msg.method) {
    case "initialize": break;
    case "initialized": return;
    case "plugin/list":
      if (process.env.FAIL) entry.enabled = false;
      result = { marketplaces: [{ name: catalog.name, path: file, plugins: [entry] }] };
      break;
    case "skills/list":
      result = { data: [{ skills: [1, 2, 3, 4].map((n) => ({
        name: name + ":" + n, pluginId: n === 4 ? name + "@other" : id, enabled: true,
      })) }] };
      break;
    case "hooks/list":
      result = { data: [{ hooks: [{eventName: "sessionStart", key: id + ":hooks", trustStatus: "untrusted"}] }] };
      break;
    default: process.exit(12);
  }
  console.log(JSON.stringify({ id: msg.id, result }));
});
`, { mode: 0o755 });
  if (process.platform === "win32") writeFileSync(join(base,"npx.cmd"), '@echo off\r\nnode "%~dp0npx" %*\r\n');
  writeFileSync(join(base, "version.json"), JSON.stringify(JSON.parse(read(join(source, "plugin.json"))).version));
  const run = (args = ["--install"], cwd = root) =>
    spawnSync(process.execPath, [join(plugin, "scripts/project-plugin.mjs"), ...args],
      { cwd, env, encoding: "utf8", timeout: 8_000 });
  return { root, other, home, env, plugin, catalog, log, run };
}

test("저장소에만 마켓플레이스를 등록하고 매번 실행 인수로만 해당 플러그인을 켠다", (t) => {
  const f = fixture(t);
  f.env.GIT_DIR = join(f.other, ".git");
  f.env.GIT_WORK_TREE = f.other;
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  const before = read(f.catalog);
  const data = JSON.parse(before);
  assert.match(data.name, /^blacktokki-[a-f0-9-]+$/u);
  const market = JSON.parse(result.stdout).id.split("@")[1];
  assert.match(market, new RegExp("^" + data.name + "-runtime-[0-9a-f]{16}$", "u"));
  const id = name + "@" + market;
  assert.deepEqual(data.plugins[0].source, { source: "local", path: "./" + relative });
  assert.equal(data.plugins[0].name, name);
  assert.equal(JSON.parse(result.stdout).id, id);
  assert.equal(JSON.parse(result.stdout).sessionStart, "untrusted");
  assert.equal(f.run().status, 0);
  assert.equal(f.run([], join(f.root, ".agents")).status, 0);
  assert.equal(read(f.catalog), before);
  const calls = read(f.log).trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(calls.length, 3);
  for (const [i, call] of calls.entries()) {
    assert.equal(call.cwd, f.root);
    assert.equal(call.workspace, f.root);
    const staging = call.args[7].split("=")[1];
    assert.match(staging, /^\.\/\.agents\/plugins\/\.blacktokki-run-[\w-]+$/u);
    assert.equal(existsSync(join(f.root, staging)), false);
    assert.deepEqual(call.args, ["--yes", "--ignore-scripts", "@openai/codex@0.180.0", "--no-daemon",
      "-c", "marketplaces." + market + ".source_type=local", "-c", "marketplaces." + market + ".source=" + staging,
      "-c", "plugins." + id + ".enabled=true", ...(i < 2 ? ["app-server"] : [])]);
  }
  const linked = JSON.parse(result.stdout).linkedSkills;
  assert.deepEqual(linked, ["review-work-approach", "open-code-review-custom", "make-weekly-summary"]);
  for (const skill of linked) {
    const path = join(f.root, ".agents/skills", skill);
    assert.ok(lstatSync(path).isSymbolicLink());
    assert.equal(realpathSync(join(path, "SKILL.md")), join(f.plugin, "skills", skill, "SKILL.md"));
    execFileSync("git", ["-C", f.root, "check-ignore", "--quiet", "--no-index", "--", ".agents/skills/" + skill]);
  }
  for (const path of [join(f.plugin, "plugin"),
    join(f.root, ".codex"), join(f.other, ".agents"), join(f.home, ".codex")]) assert.equal(existsSync(path), false, path);
});

test("Git 저장소가 아닌 작업공간에 직접 설치하고 기존 작업 기록을 보존한다", (t) => {
  const f = fixture(t, { workspace: true });
  const log = join(f.plugin, "docs/worklogs/another/main.md");
  mkdirSync(join(log, ".."), { recursive: true });
  writeFileSync(log, "preserve");
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).skills, 3);
  assert.equal(JSON.parse(read(f.catalog)).plugins[0].source.path, "./" + relative);
  assert.equal(existsSync(join(f.root, ".git")), false);
  assert.equal(read(log), "preserve");
  const summary = join(f.root, ".agents/skills/make-weekly-summary");
  assert.equal(realpathSync(summary), join(f.plugin, "skills/make-weekly-summary"));
  rmSync(summary);
  const first = JSON.parse(result.stdout).id;
  writeFileSync(log, "another entry");
  assert.equal(JSON.parse(f.run().stdout).id, first);
  assert.equal(realpathSync(summary), join(f.plugin, "skills/make-weekly-summary"));
  writeFileSync(join(f.plugin, "scripts/ensure-skills.mjs"), "// changed installer");
  assert.notEqual(JSON.parse(f.run().stdout).id, first);
  assert.equal(f.run([]).status, 0);
});

test("일반 세션 연결은 이름이 충돌하거나 상위 경로가 링크면 기존 파일과 설치 범위를 유지한다", (t) => {
  const f = fixture(t);
  const path = join(f.root, ".agents/skills");
  const custom = join(path, "make-weekly-summary");
  mkdirSync(custom, { recursive: true });
  writeFileSync(join(custom, "SKILL.md"), "custom");
  assert.notEqual(f.run().status, 0);
  assert.equal(read(join(custom, "SKILL.md")), "custom");
  assert.equal(existsSync(join(path, "review-work-approach")), false);
  assert.equal(existsSync(f.catalog), false);
  rmSync(path, { recursive: true });
  symlinkSync(f.other, path, "junction");
  assert.notEqual(f.run().status, 0);
  assert.equal(existsSync(join(f.other, "review-work-approach")), false);
  assert.equal(existsSync(f.catalog), false);
});

test("다른 플러그인과 기존 마켓플레이스는 보존하고 같은 이름의 다른 원본은 덮어쓰지 않는다", (t) => {
  const f = fixture(t);
  const item = { name: "example", source: { source: "local", path: "./plugins/example" } };
  const original = { name: "tools", interface: { displayName: "Tools" }, plugins: [item] };
  writeFileSync(f.catalog, JSON.stringify(original));
  assert.equal(f.run().status, 0);
  const updated = JSON.parse(read(f.catalog));
  assert.equal(updated.plugins.length, 2);
  assert.deepEqual({ ...updated, plugins: updated.plugins.slice(0, 1) }, original);
  updated.plugins[1].source.path = "./elsewhere";
  for (const value of [JSON.stringify(updated), "{", '{"name":"invalid.key","plugins":[]}']) {
    writeFileSync(f.catalog, value);
    assert.notEqual(f.run().status, 0);
    assert.equal(read(f.catalog), value);
  }
});

test("다른 작업 트리, 이전 스킬 사본, 경로 변경 인수와 마켓플레이스 링크를 거부한다", (t) => {
  const f = fixture(t);
  assert.notEqual(f.run([], f.other).status, 0);
  assert.notEqual(f.run(["--install"], f.other).status, 0);
  assert.notEqual(f.run(["--cd", f.other]).status, 0);
  assert.notEqual(f.run([]).status, 0);
  const outside = join(f.other, "other.json");
  writeFileSync(outside, '{"name":"other","plugins":[]}');
  if (process.platform === "win32") linkSync(outside, f.catalog);
  else symlinkSync(outside, f.catalog);
  assert.notEqual(f.run().status, 0);
  assert.equal(read(outside), '{"name":"other","plugins":[]}');
  rmSync(f.catalog);
  mkdirSync(join(f.root, ".agents/skills", name), { recursive: true });
  assert.notEqual(f.run().status, 0);
  assert.equal(existsSync(f.log), false);
  assert.equal(existsSync(f.catalog), false);
});

test("호스트가 플러그인을 활성화하지 못하면 등록 전 파일을 그대로 복원한다", (t) => {
  const f = fixture(t);
  f.env.FAIL = "1";
  assert.notEqual(f.run().status, 0);
  assert.equal(existsSync(f.catalog), false);
  assert.equal(existsSync(join(f.root, ".agents/skills")), false);
  const original = '{ "name": "tools", "plugins": [] }\n';
  writeFileSync(f.catalog, original);
  assert.notEqual(f.run().status, 0);
  assert.equal(read(f.catalog), original);
});

test("기존 /plugin 등록만 갱신하며 로컬 worklog를 캐시에 복사하거나 지우지 않는다", (t) => {
  const f = fixture(t);
  const log = join(f.plugin, "docs/worklogs/project/main.md");
  mkdirSync(join(log, ".."), { recursive: true });
  writeFileSync(log, "local");
  const previous = { name: "tools", plugins: [{ name, source: { source: "local", path: "./" + relative + "/plugin" } }] };
  writeFileSync(f.catalog, JSON.stringify(previous));
  assert.notEqual(f.run([]).status, 0);
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(read(f.catalog)).plugins[0].source.path, "./" + relative);
  assert.equal(read(log), "local");
  execFileSync("git", ["-C", f.root, "check-ignore", "--quiet", log]);
});
