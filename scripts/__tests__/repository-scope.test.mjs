import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { resolveRepositoryIdentity } from "../lib/repositories.mjs";
import { checkWorklogCoverage, worklogDirectory, worklogTarget } from "../worklog.mjs";

const pluginSource = fileURLToPath(new URL("../../", import.meta.url));

async function initialize(repository) {
  await mkdir(repository, { recursive: true });
  const git = (...args) => execFileSync("git", ["-C", repository, ...args], { stdio: "pipe" });
  git("init", "-b", "main");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--allow-empty", "-qm", "initial");
}

async function fixture(t, name, worktreeName) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "harness-scope-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const original = join(root, "original", name), tree = join(root, "linked", worktreeName);
  await initialize(original);
  await mkdir(join(root, "linked"));
  execFileSync("git", ["-C", original, "worktree", "add", "-b", "feature/linked", tree], { stdio: "pipe" });
  const data = join(original, ".agents/plugins/blacktokki-agent-plugin");
  const previous = process.env.BLACKTOKKI_WORKSPACE;
  process.env.BLACKTOKKI_WORKSPACE = original;
  t.after(() => { if (previous === undefined) delete process.env.BLACKTOKKI_WORKSPACE; else process.env.BLACKTOKKI_WORKSPACE = previous; });
  return { root, original, tree, data, name };
}

test("booking-api-v1 원본의 worktree 이름이 booking-api-v2여도 booking-api-v1 기록 경계를 사용한다", async (t) => {
  const f = await fixture(t, "booking-api-v1", "booking-api-v2");
  assert.equal(resolveRepositoryIdentity(f.tree).name, "booking-api-v1");
  assert.equal(worklogDirectory(f.tree), join(f.data, "data", "worklogs", f.name));
  assert.equal(worklogTarget(f.tree).path, join(f.data, "data", "worklogs", f.name, "feature__linked.md"));
  await writeFile(join(f.tree, "changed.py"), "value = 1\n");
  await assert.rejects(checkWorklogCoverage(f.tree), /worklog|ENOENT/u);
});

test("booking-api-v2의 임의 이름 linked worktree는 원본의 중앙 기록을 공유한다", async (t) => {
  const f = await fixture(t, "booking-api-v2", "custom-task");
  const identity = resolveRepositoryIdentity(f.tree);
  assert.equal(identity.originalRoot, f.original);
  assert.equal(identity.root, f.tree);
  assert.equal(worklogDirectory(f.tree), worklogDirectory(f.original));
  assert.equal(worklogTarget(f.tree).path, join(f.data, "data", "worklogs", f.name, "feature__linked.md"));
  assert.equal(worklogTarget(f.tree).path, worklogTarget(f.original, "feature/linked").path);
  await writeFile(join(f.tree, "changed.mjs"), "export const value = 1;\n");
  await assert.rejects(checkWorklogCoverage(f.tree), /worklog|ENOENT/u);
});

test("서로 다른 Git 원본에서 설치 전에도 스냅샷과 기록 경로를 읽는다", async (t) => {
  const cli = join(pluginSource, "scripts", "snapshot-repository.mjs");
  for (const name of ["booking-web", "booking-android", "booking-ios", "도구 Kit_v2.0"]) {
    const f = await fixture(t, name, "booking-api-v2");
    await writeFile(join(f.tree, "changed.txt"), "review");
    const snapshot = JSON.parse(execFileSync(process.execPath, [cli, f.tree], { encoding: "utf8" }));
    assert.equal(snapshot.repositoryName.normalize(), name);
    assert.equal(snapshot.originalRepository, await realpath(f.original));
    assert.equal(snapshot.repository, f.tree);
    assert.deepEqual(snapshot.changedFiles, ["changed.txt"]);
    assert.equal(worklogDirectory(f.tree).normalize(), join(f.data, "data", "worklogs", f.name).normalize());
    await assert.rejects(lstat(join(f.tree, ".agents")), { code: "ENOENT" });
    await assert.rejects(lstat(join(f.original, ".agents")), { code: "ENOENT" });
    assert.equal(worklogTarget(f.tree).path.normalize(), join(f.data, "data", "worklogs", f.name, "feature__linked.md").normalize());
  }
});

test("작업 트리 이름과 무관하게 원본을 확인하고 Git 밖에서는 실행을 거부한다", async (t) => {
  const f = await fixture(t, "outside", "booking-api-v2");
  const nested = join(f.tree, "nested");
  await mkdir(nested);
  assert.equal(resolveRepositoryIdentity(nested).name, "outside");
  assert.equal((await checkWorklogCoverage(nested)).status, "SKIPPED");
  assert.throws(() => resolveRepositoryIdentity(f.root), /Git 원본/u);
  await assert.rejects(checkWorklogCoverage(f.root), /Git 원본/u);
});

test("스냅샷과 기록은 호출자의 브랜치와 인덱스 대신 지정한 작업 트리의 상태를 읽는다", async (t) => {
  const f = await fixture(t, "app", "task");
  const other = join(f.root, "other");
  await initialize(other);
  await writeFile(join(f.tree, "task.js"), "value = 1\n");
  execFileSync("git", ["-C", f.tree, "add", "task.js"]);
  const env = { ...process.env, GIT_DIR: join(other, ".git"), GIT_WORK_TREE: other,
    GIT_INDEX_FILE: join(other, ".git/index"), GIT_OBJECT_DIRECTORY: join(other, ".git/objects") };
  const run = (file, ...args) => JSON.parse(execFileSync(process.execPath,
    [join(pluginSource, "scripts", file), ...args, f.tree], { env, encoding: "utf8" }));
  const snapshot = run("snapshot-repository.mjs");
  assert.equal(snapshot.repository, f.tree);
  assert.equal(snapshot.branch, "feature/linked");
  assert.deepEqual(snapshot.stagedFiles, ["task.js"]);
  assert.equal(run("worklog.mjs", "path").branch, "feature/linked");
});

test("작업공간의 중앙 기록 경로에 심볼릭 링크를 허용하지 않는다", async (t) => {
  const f = await fixture(t, "booking-api-v2", "custom-task");
  const redirected = join(f.root, "redirected-plugin");
  await mkdir(redirected);
  await mkdir(join(f.original, ".agents/plugins"), { recursive: true });
  await symlink(redirected, f.data, "junction");
  assert.throws(() => worklogTarget(f.tree), /실제 디렉터리/u);
});

test("작업 기록이 없는 저장소의 metadata는 디렉터리를 만들지 않는다", async (t) => {
  const f = await fixture(t, "notification-worker", "task");
  const output = execFileSync(process.execPath, [join(pluginSource, "scripts", "worklog.mjs"), "metadata", f.tree, f.root], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(output), { files: 0, dates: 0 });
  await assert.rejects(lstat(f.data), { code: "ENOENT" });
});

async function cachedCli(f) {
  const cache = join(f.root, "cache", "version-1", "blacktokki-agent-plugin");
  const files = ["scripts/worklog.mjs", "scripts/lib/project-data.mjs", "scripts/lib/repositories.mjs", "scripts/lib/redaction.mjs", "scripts/lib/worklog-lib.mjs", "rules/redaction.json", "rules/external-skills.json"];
  for (const relative of files) {
    const destination = join(cache, relative);
    await mkdir(join(destination, ".."), { recursive: true });
    await copyFile(join(pluginSource, relative), destination);
  }
  return join(cache, "scripts", "worklog.mjs");
}

test("설치 캐시에서 실행한 path CLI도 Git 원본의 작업공간을 선택한다", async (t) => {
  const f = await fixture(t, "booking-api-v2", "custom-task");
  const output = execFileSync(process.execPath, [await cachedCli(f), "path", f.tree], { encoding: "utf8" });
  const target = JSON.parse(output);
  assert.equal(target.path, join(f.data, "data", "worklogs", f.name, "feature__linked.md"));
});

test("플러그인 개발 기록은 설치 캐시와 linked worktree에서도 원본의 .agents 아래 같은 경로를 사용한다", async (t) => {
  const name = "blacktokki-agent-plugin";
  const f = await fixture(t, name, "feature-tree");
  for (const file of ["plugin.json", ".gitignore"]) await copyFile(join(pluginSource, file), join(f.original, file));
  const cli = await cachedCli(f);
  const central = join(f.data, "data", "worklogs");
  const output = execFileSync(process.execPath, [cli, "path", f.tree], { encoding: "utf8" });
  const expected = join(central, name, "feature__linked.md");
  assert.equal(JSON.parse(output).path, expected);
  assert.equal(worklogTarget(f.original, "feature/linked").path, expected);
  execFileSync("git", ["-C", f.original, "check-ignore", "--quiet", expected]);
  for (const path of [f.data, central, join(f.tree, "docs")]) await assert.rejects(lstat(path), { code: "ENOENT" });
  await mkdir(f.data, { recursive: true });
  await symlink(f.tree, join(f.data, "data"), "junction");
  assert.throws(() => worklogTarget(f.tree), /실제 디렉터리/u);
});

test("플러그인 원본 이름이 달라져도 브랜치 문서와 같은 이름의 JSON을 갱신한다", async (t) => {
  const f = await fixture(t, "plugin-local", "feature-tree");
  for (const file of ["plugin.json", ".gitignore"]) await copyFile(join(pluginSource, file), join(f.original, file));
  const central = join(f.data, "data", "worklogs");
  const cli = join(pluginSource, "scripts", "worklog.mjs");
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args], { encoding: "utf8" }));
  const sessions = join(f.root, "empty-source");
  await mkdir(sessions);
  await mkdir(join(central, f.name), { recursive: true });
  const file = join(central, f.name, "feature__linked.md");
  await writeFile(file, "# Worklog: feature/linked\n\n## 2026-12-01 검증\n\n저장 위치를 확인했다.\n\n### 변경 사항\n\n- 경로 확인\n\n### 검증 결과\n\n- 조회 성공\n");
  assert.equal(run("validate", f.tree).path, file);
  const result = run("metadata", f.tree, sessions);
  assert.equal(result.files, 1);
  assert.match(await readFile(file, "utf8"), /sessions: null/u);
  const metrics = JSON.parse(await readFile(join(f.data, "data", "metric", "feature__linked.json"), "utf8")).worklog_metrics;
  assert.equal(metrics.dates["2026-12-01"].sessions, null);
  assert.equal(execFileSync("git", ["-C", f.original, "ls-files", "--others", "--exclude-standard", "--", ".agents"], { encoding: "utf8" }), "");
  assert.deepEqual((await readdir(join(f.data, "data"))).sort(), ["metric", "worklogs"]);
  assert.deepEqual(await readdir(central), [f.name]);
});

test("비 Git 작업공간에서 저장소별로 분리하고 --workspace가 환경 및 실행 경로보다 우선한다", async (t) => {
  const f = await fixture(t, "blacktokki-agent-plugin", "task");
  const other = join(f.root, "another-plugin");
  await initialize(other);
  const shared = join(f.root, ".agents/plugins/blacktokki-agent-plugin/data/worklogs");
  const cli = await cachedCli(f);
  for (const target of [other, f.original]) {
    const expected = join(shared, resolveRepositoryIdentity(target).name, "main.md");
    const result = execFileSync(process.execPath, [cli, "path", target, "--workspace", f.root], { cwd: f.tree, encoding: "utf8" });
    assert.equal(JSON.parse(result).path, expected);
    assert.equal(worklogTarget(target, "main", f.root).path, expected);
    const env = { ...process.env };
    delete env.BLACKTOKKI_WORKSPACE;
    const fromRoot = execFileSync(process.execPath, [cli, "path", target], { cwd: f.root, env, encoding: "utf8" });
    assert.equal(JSON.parse(fromRoot).path, expected);
    assert.notEqual(worklogTarget(target, "main", target).path, expected);
  }
  await assert.rejects(lstat(shared), { code: "ENOENT" });
});
