import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";

const plugin = resolve(import.meta.dirname, "../..");
const read = (path) => readFileSync(path, "utf8");
const json = (path) => JSON.parse(read(path));
const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: "pipe" }).trim();
function write(file, content) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

// 고정 커밋과 이후 커밋이 다른 로컬 원격을 만든다. 모든 외부 전송을 차단한다.
function fixture(t, { local = false } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "project-skills-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const project = join(base, "checkout"), upstream = join(base, "upstream");
  for (const dir of [project, upstream]) git(base, "init", "-q", "-b", "main", dir);
  const commit = (cwd) => {
    git(cwd, "add", ".");
    git(cwd, "-c", "user.name=Fixture", "-c", "user.email=tests@example.invalid", "commit", "--allow-empty", "-qm", "fixture");
    return git(cwd, "rev-parse", "HEAD");
  };
  commit(project);
  const tree = join(base, "feature tree");
  git(project, "worktree", "add", "-qb", "feature", tree);
  const installation = local ? join(tree, ".agents/skills/blacktokki-agent-plugin") : join(base, "plugin cache");
  const cwd = join(tree, "src");
  mkdirSync(cwd);
  const skills = join(tree, ".agents", "plugins", "blacktokki-agent-plugin", "skills");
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
  write(join(upstream, "LICENSE"), "upstream license");
  mkdirSync(join(upstream, "unsafe"));
  symlinkSync("../LICENSE", join(upstream, "unsafe", "SKILL.md"));
  const sha = commit(upstream);
  for (const pin of Object.values(pins)) pin.commit = sha;
  write(join(upstream, names[0], "SKILL.md"), "latest");
  commit(upstream);
  for (const file of ["plugin.json", "hooks/hooks.json", "scripts/ensure-skills.mjs", "scripts/lib/project-skills.mjs", "scripts/lib/repositories.mjs",
    "scripts/worklog.mjs", "scripts/lib/redaction.mjs", "scripts/lib/worklog-lib.mjs", "rules/redaction.json"]) {
    mkdirSync(dirname(join(installation, file)), { recursive: true });
    copyFileSync(join(plugin, file), join(installation, file));
  }
  const lock = join(installation, "rules/external-skills.json");
  const save = () => write(lock, JSON.stringify(pins));
  save();
  const env = { ...process.env, PLUGIN_ROOT: installation, GIT_ALLOW_PROTOCOL: "file",
    GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "url.file://" + upstream + ".insteadOf",
    GIT_CONFIG_VALUE_0: "https://github.com/fixtures/skills.git" };
  const hookFile = json(join(installation, "plugin.json")).extensions["com.openai"].hooks;
  const event = json(join(installation, hookFile)).hooks.SessionStart[0];
  const hook = (path = cwd, source = "startup") => {
    assert.match(source, new RegExp(event.matcher));
    return spawnSync("sh", ["-c", event.hooks[0].command], {
      cwd: installation, env, encoding: "utf8",
      input: JSON.stringify({ hook_event_name: "SessionStart", source, cwd: path }),
    });
  };
  const run = (target = cwd) => spawnSync(process.execPath, [join(installation, "scripts/ensure-skills.mjs"), target],
    { cwd: installation, env, encoding: "utf8" });
  return { base, project, installation, upstream, tree, cwd, skills, pins, names, hook, run, save, env };
}

test("저장소별 설치본에서 직접 준비해도 외부 스킬은 해당 작업 트리의 전용 경로에만 생긴다", (t) => {
  const f = fixture(t, { local: true });
  const config = join(f.tree, ".codex/config.toml");
  write(config, "# existing settings\n");
  delete f.env.PLUGIN_ROOT;
  assert.equal(existsSync(f.skills), false);
  const result = spawnSync(process.execPath, [".agents/skills/blacktokki-agent-plugin/scripts/ensure-skills.mjs", "."],
    { cwd: f.tree, env: f.env, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).skills.map((entry) => entry.path),
    f.names.map((name) => join(f.skills, name, "SKILL.md")));
  assert.equal(read(config), "# existing settings\n");
  assert.equal(existsSync(join(f.installation, "skills")), false);
  assert.equal(existsSync(join(f.project, ".agents")), false);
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
  assert.doesNotMatch(JSON.parse(f.hook().stdout).hookSpecificOutput.additionalContext, /준비할 항목/u);
});

test("세션 시작은 읽기 전용이고 명시적 준비는 현재 linked worktree에서만 동작한다", (t) => {
  const f = fixture(t);
  const result = f.hook();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).hookSpecificOutput.hookEventName, "SessionStart");
  assert.equal(existsSync(join(f.tree, ".agents")), false);
  const context = JSON.parse(result.stdout).hookSpecificOutput.additionalContext;
  const [command, script, directory] = JSON.parse(context.match(/\["node".*?\]/u)[0]);
  assert.equal(command, "node");
  assert.equal(script, join(f.installation, "scripts/ensure-skills.mjs"));
  assert.equal(directory, f.cwd);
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
  assert.doesNotMatch(JSON.parse(f.hook().stdout).hookSpecificOutput.additionalContext, /준비할 항목/u);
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
  assert.equal(JSON.parse(check().stdout).reason, "NO_UNCOMMITTED_SOURCE_CHANGES");
  write(path, "local change");
  assert.equal(check().status, 2);
  write(path, original);
  const added = join(f.skills, f.names[0], "scripts/custom.mjs");
  write(added, original);
  assert.equal(check().status, 2);
  rmSync(added);
  assert.equal(check().status, 0);
  const separate = join(f.tree, ".agents/skills", f.names[0], "scripts/tool.mjs");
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
  for (const link of [join(f.tree, ".agents"), dirname(dirname(f.skills)), dirname(f.skills), f.skills, join(f.skills, "adr-skill")]) {
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(outside, link);
    const result = f.run();
    assert.equal(result.status, 1);
    assert.match(JSON.parse(result.stdout).errors[0], /실제 디렉터리/u);
    assert.deepEqual(readdirSync(outside), []);
    rmSync(link);
  }
});

test("캐시에서 개발 저장소를 준비하면 루트 skills에만 설치하고 마켓플레이스와 사용자 스킬을 보존한다", (t) => {
  const f = fixture(t);
  copyFileSync(join(plugin, "plugin.json"), join(f.tree, "plugin.json"));
  const legacy = join(f.tree, ".agents/skills/adr-skill/SKILL.md");
  const catalog = join(f.tree, ".agents/plugins/marketplace.json");
  write(legacy, "local skill");
  write(catalog, "{}");
  assert.equal(f.hook(f.base).stdout, "");
  assert.equal(f.run(f.base).status, 1);
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  const sourceSkills = join(f.tree, "skills");
  assert.deepEqual(readdirSync(sourceSkills).sort(), f.names.sort());
  for (const item of JSON.parse(result.stdout).skills) {
    assert.equal(item.path, join(sourceSkills, item.name, "SKILL.md"));
  }
  assert.equal(read(legacy), "local skill");
  assert.equal(read(catalog), "{}");
  assert.equal(existsSync(dirname(f.skills)), false);
  assert.equal(existsSync(join(f.installation, ".agents")), false);
});

test("재개 훅은 다운로드하지 않고 다음 사용 때 사라진 스킬만 복구한다", (t) => {
  const f = fixture(t);
  assert.equal(f.run().status, 0);
  const edited = join(f.skills, "software-architecture/references/guide.md");
  write(edited, "Local edits");
  rmSync(join(f.skills, "adr-skill"), { recursive: true });
  for (const mode of ["resume", "compact", "clear", "fork"]) {
    const message = JSON.parse(f.hook(f.cwd, mode).stdout).hookSpecificOutput.additionalContext;
    assert.ok(message.endsWith("준비할 항목은 adr-skill입니다."));
    assert.equal(existsSync(join(f.skills, "adr-skill")), false);
  }
  const result = JSON.parse(f.run().stdout);
  assert.deepEqual(result.skills.filter((item) => item.installed).map((item) => item.name), ["adr-skill"]);
  assert.equal(read(edited), "Local edits");
  assert.doesNotMatch(JSON.parse(f.hook(f.cwd, "resume").stdout).hookSpecificOutput.additionalContext, /준비할 항목/u);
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
    assert.equal(entry.path, join(another, ".agents/plugins/blacktokki-agent-plugin/skills", entry.name, "SKILL.md"));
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
  for (const name of f.names) {
    const entries = both.map((result) => result.skills.find((item) => item.name === name));
    assert.equal(entries[0].path, entries[1].path);
    assert.equal(entries.filter((entry) => entry.installed).length, 1);
    assert.match(read(entries[0].path), /Pinned/u);
  }
  assert.deepEqual(readdirSync(f.skills).sort(), f.names.sort());
});
