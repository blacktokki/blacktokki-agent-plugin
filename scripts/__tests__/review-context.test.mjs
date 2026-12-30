import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { validateWorklogContent, worklogDirectory, worklogFilename } from "../worklog.mjs";

const script = resolve(import.meta.dirname, "../../skills/open-code-review-custom/scripts/review-context.mjs");
const run = (...args) => execFileSync(process.execPath, [script, ...args], { encoding: "utf8", stdio: "pipe" });
const draft = (fields, time) => run("--draft", JSON.stringify(fields)).trimEnd().replace(/\S+$/u, time);
const early = "2026-12-01T02:00:00.000Z";
const late = "2026-12-01T03:00:00.000Z";

function fixture(t) {
  const workspace = realpathSync(mkdtempSync(join(tmpdir(), "review-context-")));
  t.after(() => rmSync(workspace, { force: true, recursive: true }));
  const repo = join(workspace, "calendar-api");
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
  mkdirSync(repo);
  git("init", "-b", "main");
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-qm", "initial");
  const dir = worklogDirectory(repo, workspace);
  function write(branch, entry) {
    mkdirSync(dir, { recursive: true });
    const content = "# Worklog: " + branch + "\n\n" + entry + "\n";
    validateWorklogContent(content, branch);
    writeFileSync(join(dir, worklogFilename(branch)), content);
  }
  const read = (target = repo, base = workspace) => JSON.parse(run(target, "--workspace", base));
  return { workspace, repo, git, dir, write, read };
}

test("조회와 초안 생성은 기록을 만들지 않고 확정한 필드만 반환한다", (t) => {
  const f = fixture(t);
  assert.deepEqual(f.read(), { report: null, relatedSources: null, records: {} });
  const entry = run("--draft", JSON.stringify({ relatedSources: ["calendar-web", "calendar-app"] }));
  assert.ok(!existsSync(f.dir));
  f.write("main", entry);
  const result = f.read();
  assert.equal(result.report, null);
  assert.deepEqual(result.relatedSources, ["calendar-web", "calendar-app"]);
  assert.equal(result.records.relatedSources.file, "main.md");
  assert.equal(f.read(f.repo, f.repo).relatedSources, null);
});

test("Git 밖의 형제 폴더에서만 공용 리뷰 기본값을 읽고 세션에 따로 기록하지 않는다", (t) => {
  const f = fixture(t);
  f.write("main", draft({ report: "사용자 피해가 큰 문제만", relatedSources: ["calendar-web"] }, early));
  const session = join(f.workspace, "projects");
  mkdirSync(session);
  assert.deepEqual(f.read(f.repo, session), f.read());
  assert.equal(existsSync(join(session, ".agents")), false);
  const nested = join(session, "nested");
  mkdirSync(nested);
  assert.equal(f.read(f.repo, nested).report, null);
  execFileSync("git", ["init", "-q", session]);
  assert.equal(f.read(f.repo, session).report, null);
});

test("상위의 .agents 링크를 통해 다른 작업공간의 기본값을 가져오지 않는다", (t) => {
  const f = fixture(t);
  const other = fixture(t);
  other.write("main", draft({ report: "일반" }, early));
  symlinkSync(join(other.workspace, ".agents"), join(f.workspace, ".agents"), "junction");
  const session = join(f.workspace, "projects");
  mkdirSync(session);
  assert.equal(f.read(f.repo, session).report, null);
});

test("원본의 모든 브랜치에서 항목마다 최근 결정을 사용하고 다른 작업 트리에서도 읽는다", (t) => {
  const f = fixture(t);
  f.write("feature/update", draft({ report: "일반" }, late));
  f.write("main", draft({ report: "사용자 피해가 큰 문제만", relatedSources: ["calendar-web"] }, early));
  const tree = join(f.workspace, "other-name");
  f.git("worktree", "add", "--detach", tree);
  const result = f.read(tree);
  assert.equal(result.report, "일반");
  assert.equal(result.records.report.file, "feature__update.md");
  assert.deepEqual(result.relatedSources, ["calendar-web"]);
  f.write("release", draft({ relatedSources: [] }, late));
  assert.deepEqual(f.read().relatedSources, []);
  assert.equal(f.read().report, "일반");
});

test("확인 시각이 같은 상충 결정은 해당 항목만 다시 묻는다", (t) => {
  const f = fixture(t);
  f.write("main", draft({ report: "일반", relatedSources: [] }, early));
  f.write("other", draft({ report: "사용자 피해가 큰 문제만" }, early));
  const result = f.read();
  assert.equal(result.report, null);
  assert.equal(result.records.report.conflict, true);
  assert.deepEqual(result.relatedSources, []);
});

test("일반 작업의 개발 방향은 코드 리뷰 기본값으로 읽지 않는다", (t) => {
  const f = fixture(t);
  f.write("main", draft({ report: "일반", relatedSources: [] }, early));
  const before = f.read();
  const change = draft({ report: "사용자 피해가 큰 문제만", relatedSources: ["calendar-web"] }, late)
    .replace("코드 리뷰 기준 결정", "화면 표시 변경")
    .replace("### 변경 사항", "### 개발 방향\n\n- 이번 화면에 한해 표시 대상을 제한한다.\n\n### 변경 사항");
  f.write("feature/display", change);
  assert.deepEqual(f.read(), before);
});

test("본문의 과거 기록과 인용·코드 예시를 결정으로 오인하지 않는다", (t) => {
  const f = fixture(t);
  const entry = draft({ report: "일반" }, early);
  f.write("main", [
    entry.replace("코드 리뷰 기준 결정", "리뷰 결과"),
    "~~~md", entry, "~~~", entry.replace(/^/gmu, "> "),
  ].join("\n"));
  assert.equal(f.read().report, null);
});

test("이름 외의 경로나 명령, 잘못된 기본값과 빈 결정을 거부한다", () => {
  for (const fields of [{}, { relatedSources: ["../other"] }, { relatedSources: ["a; b"] }, { relatedSources: ["web", "web"] },
    { report: "추정" }, { report: "일반", extra: "x" }]) {
    assert.throws(() => run("--draft", JSON.stringify(fields)));
  }
});

test("외부 파일에 연결된 기록과 Git 보호가 없는 기록을 사용하지 않는다", (t) => {
  const f = fixture(t);
  f.write("main", draft({ relatedSources: [] }, early));
  linkSync(join(f.dir, "main.md"), join(f.workspace, "other.md"));
  const read = () => spawnSync(process.execPath, [script, f.repo, "--workspace", f.workspace], { encoding: "utf8" });
  assert.match(read().stderr, /단일 일반 파일/u);
  execFileSync("git", ["init", "-q", f.workspace]);
  assert.match(read().stderr, /Git 제외/u);
});

test("지표 YAML 뒤에 빈 줄이 있는 기존 브랜치 기록도 CRLF 그대로 읽는다", (t) => {
  const f = fixture(t);
  const entry = draft({ relatedSources: ["calendar-web", "calendar-app"] }, early);
  const content = "---\nworklog_metrics:\n  dates: {}\n---\n\n# Worklog: main\n\n" + entry + "\n";
  mkdirSync(f.dir, { recursive: true });
  writeFileSync(join(f.dir, "main.md"), content.replaceAll("\n", "\r\n"));
  assert.deepEqual(f.read().relatedSources, ["calendar-web", "calendar-app"]);
  assert.equal(f.read().report, null);
});
