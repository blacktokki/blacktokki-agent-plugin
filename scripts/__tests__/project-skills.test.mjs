import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

const plugin = resolve(import.meta.dirname, "../..");
const read = (path) => readFileSync(path, "utf8");
const json = (path) => JSON.parse(read(path));
const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: "pipe" }).trim();
function write(file, content) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

// 테스트에서는 npx skills의 프로젝트 복사와 잠금 파일 출력을 로컬 원본으로 재현한다.
function mockSkills(base, sha) {
  writeFileSync(join(base, "npx"), String.raw`#!/usr/bin/env node
const assert = require("node:assert/strict");
const fs = require("node:fs"), { join } = require("node:path");
const args = process.argv.slice(2), name = args[6], url = args[4];
assert.deepEqual(args, ["--yes", "--ignore-scripts", "skills@1.12.2", "add", url, "--skill", name,
  "--agent", "universal", "--project", "--copy", "--yes", "--json"]);
assert.equal(process.env.DISABLE_TELEMETRY, "1");
assert.equal(process.env.GIT_DIR, undefined);
const prefix = "https://github.com/fixtures/skills/tree/${sha}/";
assert.ok(url.startsWith(prefix));
const directory = url.slice(prefix.length);
const target = join(".agents", "skills", name);
fs.cpSync(join(__dirname, "pinned", directory), target, { recursive: true });
if (directory === "unsafe") fs.symlinkSync(__dirname, join(target, "link"), "junction");
const entry = { source: "fixtures/skills", sourceType: "github", commit: "${sha}",
  skillPath: directory + "/SKILL.md", installMode: "copy" };
if (process.env.BAD_LOCK === name) entry.commit = "0".repeat(40);
fs.writeFileSync("skills-lock.json", JSON.stringify({ skills: { [name]: entry } }));
`, { mode: 0o755 });
  if (process.platform === "win32") write(join(base, "npx.cmd"), '@echo off\r\nnode "%~dp0npx" %*\r\n');
  const stub = join(base, "license.mjs");
  write(stub, `globalThis.fetch = async url => {
    if (url !== "https://raw.githubusercontent.com/fixtures/skills/${sha}/LICENSE") throw Error("unexpected URL");
    return new Response("upstream license");
  };`);
  return { PATH: base + delimiter + process.env.PATH, NODE_OPTIONS: "--import=" + pathToFileURL(stub).href };
}

function fixture(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "project-skills-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const project = join(base, "checkout"), upstream = join(base, "upstream");
  for (const dir of [project, upstream]) git(base, "init", "-q", "-b", "main", dir);
  const commit = (cwd) => {
    git(cwd, "-c", "core.autocrlf=false", "add", ".");
    git(cwd, "-c", "user.name=Fixture", "-c", "user.email=tests@example.invalid", "commit", "--allow-empty", "-qm", "fixture");
    return git(cwd, "rev-parse", "HEAD");
  };
  commit(project);
  const tree = join(base, "feature tree");
  git(project, "worktree", "add", "-qb", "feature", tree);
  const installation = join(base, "plugin cache");
  const cwd = join(tree, "src");
  mkdirSync(cwd);
  const skills = join(tree, ".agents", "skills");
  const pins = json(join(plugin, "rules/external-skills.json"));
  const names = Object.keys(pins);
  for (const name of names) {
    const directory = join(upstream, name);
    write(join(directory, "SKILL.md"), "---\nname: " + name + "\n---\nPinned\n");
    write(join(directory, "references", "guide.md"), "guide");
    const code = "export const version = 1;\n";
    write(join(directory, "scripts", "tool.mjs"), code);
    pins[name].sourceSha256 = { "scripts/tool.mjs": createHash("sha256").update(code).digest("hex") };
    pins[name].directory = name;
    pins[name].source = "fixtures/skills";
  }
  const sha = commit(upstream);
  cpSync(upstream, join(base, "pinned"), { recursive: true, filter: (path) => path !== join(upstream, ".git") });
  write(join(base, "pinned/unsafe/SKILL.md"), "---\nname: adr-skill\n---\n");
  for (const pin of Object.values(pins)) pin.commit = sha;
  write(join(upstream, names[0], "SKILL.md"), "latest");
  commit(upstream);
  for (const file of ["plugin.json", "scripts/ensure-skills.mjs", "scripts/lib/project-skills.mjs", "scripts/lib/project-data.mjs", "scripts/lib/repositories.mjs",
    "scripts/worklog.mjs", "scripts/lib/redaction.mjs", "scripts/lib/worklog-lib.mjs", "rules/redaction.json"]) {
    mkdirSync(dirname(join(installation, file)), { recursive: true });
    copyFileSync(join(plugin, file), join(installation, file));
  }
  const lock = join(installation, "rules/external-skills.json");
  const save = () => write(lock, JSON.stringify(pins));
  save();
  const env = { ...process.env, PLUGIN_ROOT: installation, GIT_ALLOW_PROTOCOL: "file", ...mockSkills(base, sha) };
  if (process.platform === "win32") delete env.Path;
  delete env.BLACKTOKKI_WORKSPACE;
  const run = (target = cwd, ...options) => spawnSync(process.execPath, [join(installation, "scripts/ensure-skills.mjs"), target, ...options],
    { cwd: installation, env, encoding: "utf8" });
  return { base, project, installation, upstream, tree, cwd, skills, pins, names, run, save, env };
}

test("사용자 설치본은 로컬 마켓플레이스 없이 세션 작업공간의 외부 스킬을 공유한다", (t) => {
  const f = fixture(t);
  assert.equal(existsSync(join(f.base, ".agents")), false);
  const first = f.run(f.base, "--workspace", f.base);
  assert.equal(first.status, 0, first.stderr);
  const expected = f.names.map((name) => join(f.base, ".agents/skills", name, "SKILL.md"));
  assert.deepEqual(JSON.parse(first.stdout).skills.map((item) => item.path), expected);
  for (const target of [f.cwd, f.project]) {
    const again = f.run(target, "--workspace", f.base);
    assert.equal(again.status, 0, again.stderr);
    const entries = JSON.parse(again.stdout).skills;
    assert.deepEqual(entries.map((item) => item.path), expected);
    assert.ok(entries.every((item) => !item.installed));
  }
  assert.equal(existsSync(join(f.tree, ".agents")), false);
  assert.equal(existsSync(join(f.project, ".agents")), false);
  assert.equal(existsSync(join(f.base, ".git")), false);
  assert.equal(existsSync(join(f.base, ".agents/plugins")), false);
  assert.equal(existsSync(join(f.base, ".codex/config.toml")), false);
  assert.equal(existsSync(join(f.installation, ".agents")), false);
  for (const name of f.names) assert.ok(read(join(f.base, ".gitignore")).includes("/.agents/skills/" + name + "/"));
});

test("형제 저장소의 기존 공용 기록이 있으면 상위 스킬을 재사용하고 대상 저장소를 수정하지 않는다", (t) => {
  const f = fixture(t);
  const session = join(f.base, "projects");
  mkdirSync(session);
  const first = f.run(f.base, "--workspace", f.base);
  assert.equal(first.status, 0, first.stderr);
  mkdirSync(join(f.base, ".agents/plugins/blacktokki-agent-plugin/data/worklogs/checkout"), { recursive: true });
  const again = f.run(f.cwd, "--workspace", session);
  assert.equal(again.status, 0, again.stderr);
  assert.deepEqual(JSON.parse(again.stdout).skills, JSON.parse(first.stdout).skills.map((item) => ({ ...item, installed: false })));
  for (const root of [f.tree, f.project, session]) {
    assert.equal(existsSync(join(root, ".agents")), false);
    assert.equal(existsSync(join(root, ".gitignore")), false);
  }
});

test("세션 루트가 다른 Git 작업 트리이거나 대상이 루트 밖이면 대상 저장소에만 준비한다", (t) => {
  const f = fixture(t);
  for (const workspace of [f.project, f.cwd, f.installation]) {
    f.env.BLACKTOKKI_WORKSPACE = f.base;
    const result = f.run(f.cwd, "--workspace", workspace);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).skills.map((entry) => entry.path),
      f.names.map((name) => join(f.skills, name, "SKILL.md")));
  }
  assert.equal(existsSync(join(f.base, ".agents")), false);
  assert.equal(existsSync(join(f.project, ".agents")), false);
  assert.equal(existsSync(join(f.installation, ".agents")), false);
  assert.equal(f.run(f.cwd, "--workspace").status, 1);
});

test("호출 환경이 다른 원본을 가리켜도 지정한 linked worktree에만 외부 스킬을 설치한다", (t) => {
  const f = fixture(t);
  Object.assign(f.env, { GIT_DIR: join(f.upstream, ".git"), GIT_WORK_TREE: f.upstream,
    GIT_COMMON_DIR: join(f.upstream, ".git"), GIT_INDEX_FILE: join(f.upstream, ".git/index") });
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).skills.map((entry) => entry.path),
    f.names.map((name) => join(f.skills, name, "SKILL.md")));
  assert.equal(existsSync(join(f.upstream, ".agents")), false);
  assert.equal(existsSync(join(f.project, ".agents")), false);
});

test("명시적 준비는 현재 linked worktree에서만 동작한다", (t) => {
  const f = fixture(t);
  assert.equal(existsSync(join(f.tree, ".agents")), false);
  const first = f.run();
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(readdirSync(f.skills).sort(), f.names.sort());
  for (const item of JSON.parse(first.stdout).skills) {
    assert.equal(item.path, join(f.skills, item.name, "SKILL.md"));
    assert.ok(item.installed);
  }
  for (const name of f.names) {
    assert.match(read(join(f.skills, name, "SKILL.md")), /Pinned/u);
    assert.equal(read(join(f.skills, name, "references/guide.md")), "guide");
  }
  assert.equal(read(join(f.skills, "open-code-review-delegate/LICENSE")), "upstream license");
  assert.match(read(join(f.skills, "software-architecture/agents/openai.yaml")), /allow_implicit_invocation: false/u);
  assert.equal(existsSync(join(f.project, ".agents")), false);
  assert.equal(existsSync(join(f.installation, ".agents")), false);
  assert.equal(existsSync(join(f.tree, "skills-lock.json")), false);
  const path = join(f.skills, "software-architecture/SKILL.md");
  const local = "---\nname: software-architecture\n---\nLocal edits\n";
  write(path, local);
  rmSync(f.upstream, { recursive: true });
  const second = f.run();
  assert.equal(second.status, 0, second.stderr);
  assert.ok(JSON.parse(second.stdout).skills.every((item) => !item.installed));
  assert.equal(read(path), local);
});

test("작업 기록은 설치 원본과 일치하는 미추적 파일만 제외하고 편집·추가·스테이징된 파일은 검사한다", (t) => {
  const f = fixture(t);
  const result = f.run();
  assert.equal(result.status, 0, result.stdout);
  const check = () => spawnSync(process.execPath, [join(f.installation, "scripts/worklog.mjs"), "check", f.tree],
    { encoding: "utf8" });
  const path = join(f.skills, f.names[0], "scripts/tool.mjs");
  const original = read(path);
  git(f.tree, "check-ignore", "--quiet", path);
  // 제외 규칙이 빠진 기존 설치본에서도 고정 원본만 작업 기록 대조에서 제외한다.
  write(join(f.tree, ".gitignore"), "");
  assert.equal(JSON.parse(check().stdout).reason, "NO_UNCOMMITTED_SOURCE_CHANGES");
  write(path, "local change");
  assert.equal(check().status, 2);
  write(path, original);
  const added = join(f.skills, f.names[0], "scripts/custom.mjs");
  write(added, original);
  assert.equal(check().status, 2);
  rmSync(added);
  assert.equal(check().status, 0);
  const separate = join(f.tree, ".agents/skills", "custom-skill", "scripts/tool.mjs");
  write(separate, original);
  assert.equal(check().status, 2);
  rmSync(separate);
  git(f.tree, "add", path);
  assert.equal(check().status, 2);
});

test("기존 디렉터리와 잘못된 이름은 덮어쓰지 않고 다른 스킬을 각각 설치한다", (t) => {
  const f = fixture(t);
  const original = join(f.skills, "adr-skill/SKILL.md");
  write(original, "---\nname: local-skill\n---\n");
  write(join(f.skills, "harness-diagnostics/local.md"), "preserve");
  const result = f.run();
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).errors.length, 2);
  assert.match(read(original), /local-skill/u);
  assert.deepEqual(readdirSync(join(f.skills, "harness-diagnostics")), ["local.md"]);
  assert.ok(existsSync(join(f.skills, "open-code-review-delegate/SKILL.md")));
});

test("외부 네 폴더와 기록만 제외하고 기존 Git 규칙, 일반 스킬과 잠금 파일을 보존한다", (t) => {
  const f = fixture(t);
  const ignore = join(f.tree, ".gitignore");
  const before = "# existing\r\n/.agents/skills/adr-skill/\r\n*.bak";
  write(ignore, before);
  write(join(f.skills, "custom-skill/SKILL.md"), "local");
  write(join(f.skills, "setup.js"), "// project");
  write(join(f.tree, "skills-lock.json"), "{}");
  assert.equal(f.run().status, 0);
  const result = read(ignore);
  assert.ok(result.startsWith(before + "\r\n"));
  assert.doesNotMatch(result, /(?<!\r)\n/u);
  for (const name of f.names) {
    const path = ".agents/skills/" + name + "/";
    assert.equal(result.split("\r\n").filter((line) => line === "/" + path).length, 1);
    git(f.tree, "check-ignore", "--quiet", path + "scripts/tool.mjs");
    assert.equal(git(f.tree, "ls-files", "--others", "--exclude-standard", "--", path), "");
  }
  for (const dir of [f.tree, f.project]) {
    git(dir, "check-ignore", "--quiet", ".agents/plugins/blacktokki-agent-plugin/data/worklogs/project/main.md");
    git(dir, "check-ignore", "--quiet", ".agents/plugins/blacktokki-agent-plugin/data/metric/main.json");
  }
  assert.deepEqual(git(f.tree, "ls-files", "--others", "--exclude-standard", "--", ".agents", "skills-lock.json").split("\n"),
    [".agents/skills/custom-skill/SKILL.md", ".agents/skills/setup.js", "skills-lock.json"]);
  assert.equal(f.run().status, 0);
  assert.equal(read(ignore), result);
  assert.equal(read(join(f.tree, "skills-lock.json")), "{}");
});

test("하위 작업공간의 기록과 지표만 추가로 제외하고 스킬은 작업 트리 루트에 둔다", (t) => {
  const f = fixture(t);
  const workspace = join(f.cwd, "app [12]");
  mkdirSync(workspace);
  const run = () => f.run(f.tree, "--workspace", workspace);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.ok(JSON.parse(result.stdout).skills.every(({ path }) => path.startsWith(f.skills)));
  const data = ".agents/plugins/blacktokki-agent-plugin/data/";
  for (const file of ["worklogs/checkout/main.md", "metric/main.json"]) {
    git(workspace, "check-ignore", "--quiet", "--", data + file);
    assert.throws(() => git(f.tree, "check-ignore", "--quiet", "--", "src/app 1/" + data + file), { status: 1 });
  }
  const rules = read(join(f.tree, ".gitignore"));
  assert.equal(run().status, 0);
  assert.equal(read(join(f.tree, ".gitignore")), rules);
  assert.equal(existsSync(join(workspace, ".agents")), false);
  write(join(workspace, ".gitignore"), "!/" + data + "metric/\n");
  const conflict = run();
  assert.equal(conflict.status, 1);
  assert.match(JSON.parse(conflict.stdout).errors[0], /metric/u);
  assert.equal(JSON.parse(conflict.stdout).skills.length, f.names.length);
});

test("하위 작업공간에서 사용하지 않는 상위 지표와 Git 원본의 추적 파일은 스킬 준비를 막지 않는다", (t) => {
  const f = fixture(t);
  const data = ".agents/plugins/blacktokki-agent-plugin/data";
  const unused = [[f.tree, data + "/metric/.gitkeep"], [f.project, data + "/worklogs/checkout/main.md"]];
  for (const [root, path] of unused) {
    write(join(root, path), "preserve\n");
    git(root, "add", "--", path);
  }
  for (const installed of [true, false]) {
    const result = f.run(f.tree, "--workspace", f.cwd);
    assert.equal(result.status, 0, result.stdout);
    const response = JSON.parse(result.stdout);
    assert.deepEqual(response.errors, []);
    assert.deepEqual(response.skills.map((item) => item.installed), f.names.map(() => installed));
  }
  for (const [root, path] of unused) {
    assert.equal(git(root, "ls-files", "--", path), path);
    assert.equal(read(join(root, path)), "preserve\n");
  }
});

test("중첩 저장소에 준비할 때 스킬과 기록을 각각 관리하는 작업 트리에 규칙을 적용한다", (t) => {
  const f = fixture(t);
  const agents = join(f.base, ".agents");
  git(f.project, "worktree", "add", "-q", "--detach", agents, "HEAD");
  const nested = join(agents, "plugins/blacktokki-agent-plugin");
  git(agents, "init", "-q", nested);
  const run = () => f.run(f.project, "--workspace", f.base);
  const result = run();
  assert.equal(result.status, 0, result.stdout);
  for (const name of f.names) git(agents, "check-ignore", "--quiet", "--", "skills/" + name + "/SKILL.md");
  for (const path of ["data/worklogs/checkout/main.md", "data/metric/main.json"]) {
    git(nested, "check-ignore", "--quiet", "--", path);
  }
  assert.equal(existsSync(join(f.base, ".gitignore")), false);
  assert.equal(existsSync(join(nested, "data")), false);
  const before = [agents, nested].map((root) => read(join(root, ".gitignore")));
  assert.equal(run().status, 0);
  assert.deepEqual([agents, nested].map((root) => read(join(root, ".gitignore"))), before);
});

test("사용 중인 지표가 추적되면 기록 오류와 함께 정상 스킬을 반환한다", (t) => {
  const f = fixture(t);
  const path = ".agents/plugins/blacktokki-agent-plugin/data/metric/main.json";
  write(join(f.cwd, path), "{}\n");
  git(f.cwd, "add", "--", path);
  const result = f.run(f.tree, "--workspace", f.cwd);
  assert.equal(result.status, 1);
  const { skills, errors } = JSON.parse(result.stdout);
  assert.equal(skills.length, f.names.length);
  assert.match(errors.join(), /metric/u);
  assert.equal(git(f.cwd, "ls-files", "--", path), path);
});

test("외부 스킬을 다시 포함하는 규칙과 충돌하면 해당 스킬은 다운로드하지 않는다", (t) => {
  const f = fixture(t);
  const rules = "/.agents/skills/adr-skill/\n!/.agents/skills/adr-skill/\n";
  write(join(f.tree, ".gitignore"), rules);
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(JSON.parse(result.stdout).errors[0], /Git 제외 규칙/u);
  assert.equal(existsSync(join(f.skills, "adr-skill")), false);
  assert.ok(read(join(f.tree, ".gitignore")).startsWith(rules));
});

test("npx skills가 다른 커밋을 기록하면 해당 스킬만 설치하지 않는다", (t) => {
  const f = fixture(t);
  f.env.BAD_LOCK = "adr-skill";
  const result = f.run();
  assert.equal(result.status, 1, result.stderr);
  assert.match(JSON.parse(result.stdout).errors.join(), /npx skills.*커밋/u);
  assert.equal(existsSync(join(f.skills, "adr-skill")), false);
  assert.equal(readdirSync(f.skills).length, 3);
});

test("원격 심볼릭 링크·잘못된 커밋·다운로드 실패가 불완전한 설치를 남기지 않는다", (t) => {
  const f = fixture(t);
  f.pins["adr-skill"].directory = "unsafe";
  f.pins["harness-diagnostics"].commit = "main";
  f.pins["software-architecture"].commit = "1".repeat(40);
  f.save();
  const result = f.run();
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).errors.length, 3);
  assert.deepEqual(readdirSync(f.skills), ["open-code-review-delegate"]);
});

test("상위 경로나 스킬 이름에 심볼릭 링크가 있으면 외부로 쓰지 않는다", (t) => {
  const f = fixture(t);
  const outside = join(f.base, "outside");
  mkdirSync(outside);
  for (const link of [dirname(f.skills), f.skills, join(f.skills, "adr-skill")]) {
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(outside, link, "junction");
    const result = f.run();
    assert.equal(result.status, 1);
    assert.match(JSON.parse(result.stdout).errors[0], /실제 디렉터리/u);
    assert.deepEqual(readdirSync(outside), []);
    rmSync(link);
  }
});

test("캐시에서 개발 저장소를 준비해도 .agents/skills에만 설치하고 마켓플레이스와 기존 편집을 보존한다", (t) => {
  const f = fixture(t);
  copyFileSync(join(plugin, "plugin.json"), join(f.tree, "plugin.json"));
  const legacy = join(f.tree, ".agents/skills/adr-skill/SKILL.md");
  const catalog = join(f.tree, ".agents/plugins/marketplace.json");
  write(legacy, "---\nname: adr-skill\n---\nlocal skill");
  write(catalog, "{}");
  assert.equal(existsSync(join(f.base, ".agents")), false);
  assert.equal(f.run(f.base).status, 1);
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  const sourceSkills = join(f.tree, ".agents/skills");
  assert.deepEqual(readdirSync(sourceSkills).sort(), f.names.sort());
  for (const item of JSON.parse(result.stdout).skills) {
    assert.equal(item.path, join(sourceSkills, item.name, "SKILL.md"));
  }
  assert.match(read(legacy), /local skill$/u);
  assert.equal(read(catalog), "{}");
  assert.equal(existsSync(join(f.tree, "skills")), false);
  assert.equal(existsSync(join(f.installation, ".agents")), false);
});

test("다음 사용 때 사라진 스킬만 복구하고 기존 편집을 유지한다", (t) => {
  const f = fixture(t);
  assert.equal(f.run().status, 0);
  const edited = join(f.skills, "software-architecture/references/guide.md");
  write(edited, "Local edits");
  rmSync(join(f.skills, "adr-skill"), { recursive: true });
  const result = JSON.parse(f.run().stdout);
  assert.deepEqual(result.skills.filter((item) => item.installed).map((item) => item.name), ["adr-skill"]);
  assert.equal(read(edited), "Local edits");
});

test("서로 다른 저장소는 캐시나 전역 데이터 없이 각각 외부 원본을 준비한다", (t) => {
  const f = fixture(t);
  const another = join(f.base, "other");
  git(f.base, "init", "-q", "-b", "main", another);
  const one = JSON.parse(f.run().stdout);
  assert.equal(existsSync(join(another, ".agents")), false);
  const two = JSON.parse(f.run(another).stdout);
  assert.equal(two.skills.length, 4);
  for (const entry of two.skills) {
    assert.equal(entry.path, join(another, ".agents/skills", entry.name, "SKILL.md"));
    assert.notEqual(entry.path, one.skills.find((item) => item.name === entry.name).path);
    assert.equal(entry.installed, true);
  }
});

test("동시 첫 사용은 완성된 원본 하나만 남기고 같은 경로를 반환한다", async (t) => {
  const f = fixture(t);
  const prepare = async () => {
    const { stdout } = await promisify(execFile)(process.execPath,
      [join(f.installation, "scripts/ensure-skills.mjs"), f.cwd],
      { cwd: f.installation, env: f.env });
    return JSON.parse(stdout);
  };
  const both = await Promise.all([prepare(), prepare()]);
  const rules = read(join(f.tree, ".gitignore")).split(/\r?\n/u);
  for (const name of f.names) {
    assert.equal(rules.filter((line) => line === "/.agents/skills/" + name + "/").length, 1);
    const entries = both.map((result) => result.skills.find((item) => item.name === name));
    assert.equal(entries[0].path, entries[1].path);
    assert.equal(entries.filter((entry) => entry.installed).length, 1);
    assert.match(read(entries[0].path), /Pinned/u);
  }
  assert.deepEqual(readdirSync(f.skills).sort(), f.names.sort());
});
