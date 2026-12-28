import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync,
  symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import test from "node:test";
import { gitEnvironment } from "../lib/repositories.mjs";

const source = resolve(import.meta.dirname, "../..");
const name = "blacktokki-agent-plugin";
const relative = ".agents/plugins/" + name + "/plugin";
const read = (path) => readFileSync(path, "utf8");

// 실제 사용자 설정과 네트워크를 사용하지 않는다. 호스트 요청과 실행 인수도 검사한다.
function fixture(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "plugin-install-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "project one"), other = join(base, "other"), home = join(base, "home");
  const plugin = join(root, relative), catalog = join(root, ".agents/plugins/marketplace.json");
  const env = { ...gitEnvironment(), PATH: base + delimiter + process.env.PATH,
    HOME: home, CODEX_HOME: join(home, ".codex"), npm_config_offline: "true", GIT_ALLOW_PROTOCOL: "file" };
  for (const dir of [root, other]) execFileSync("git", ["init", "-q", "-b", "main", dir], { env });
  mkdirSync(home);
  for (const path of ["plugin.json", ".agents/plugins/marketplace.json", "hooks/hooks.json",
    "scripts/project-plugin.mjs", "scripts/ensure-skills.mjs", "scripts/lib/repositories.mjs"]) {
    cpSync(join(source, path), join(plugin, path));
  }
  const log = join(base, "calls");
  writeFileSync(join(base, "npx"), String.raw`#!/usr/bin/env node
const fs = require("node:fs"), args = process.argv.slice(2);
const catalog = require(process.cwd() + "/.agents/plugins/marketplace.json");
const name = "blacktokki-agent-plugin", id = name + "@" + catalog.name;
const file = process.cwd() + "/.agents/plugins/marketplace.json";
const entry = { id, installed: true, enabled: true, localVersion: require("./version.json"),
  source: { path: process.cwd() + "/.agents/plugins/" + name + "/plugin" } };
fs.appendFileSync(__dirname + "/calls", JSON.stringify({ args, cwd: process.cwd() }) + "\n");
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
  const id = name + "@" + data.name;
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
    assert.deepEqual(call.args, ["--yes", "--ignore-scripts", "@openai/codex@0.180.0", "--no-daemon",
      "-c", "marketplaces." + data.name + ".source_type=local", "-c", "marketplaces." + data.name + ".source=./",
      "-c", "plugins." + id + ".enabled=true", ...(i < 2 ? ["app-server"] : [])]);
  }
  for (const path of [join(f.root, ".agents/skills"), join(f.root, ".agents/plugins", name, "skills"),
    join(f.root, ".codex"), join(f.other, ".agents"), join(f.home, ".codex")]) assert.equal(existsSync(path), false, path);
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
  symlinkSync(outside, f.catalog);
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
  const original = '{ "name": "tools", "plugins": [] }\n';
  writeFileSync(f.catalog, original);
  assert.notEqual(f.run().status, 0);
  assert.equal(read(f.catalog), original);
});
