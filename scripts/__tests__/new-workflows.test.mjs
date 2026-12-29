import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { linkSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkWorklogCoverage, validateDocsLinks, validateWorklog, validateWorklogContent, validateWorklogLinks, worklogFilename, worklogTarget } from "../worklog.mjs";

test("worklog 파일명은 슬래시만 __로 바꾸고 다른 문자를 그대로 보존한다", () => {
  for (const [branch, filename] of [
    ["feature/stock-list,filters", "feature__stock-list,filters.md"],
    ["feature/한글+50%#값(검증);&=", "feature__한글+50%#값(검증);&=.md"],
    ["feature/literal%2C", "feature__literal%2C.md"],
  ]) {
    execFileSync("git", ["check-ref-format", "--branch", branch], { stdio: "pipe" });
    assert.equal(worklogFilename(branch), filename);
  }
  assert.notEqual(worklogFilename("feature/a,b"), worklogFilename("feature/a%2Cb"));
  assert.notEqual(worklogFilename("feature/a"), worklogFilename("feature-a"));
  assert.equal(worklogFilename("feature/a_b"), "feature__a_b.md");
  assert.equal(worklogFilename("feature__a"), "feature__a.md");
  assert.throws(() => worklogFilename(""), /브랜치/u);
});

test("worklog은 파일별 변경 설명과 실제 검증을 담은 완료 보고서 형식을 허용한다", () => {
  const content = `# Worklog: feature/example

## 2026-09-23 동기화 간격 조정

백그라운드에서도 목록을 갱신하도록 폴링 간격을 조정했다.

### 변경 사항

- \`src/sync.ts\`: 비활성 창에서 타이머를 유지하고 기본 조회 간격을 설정했다.

\`\`\`diff
+ refetchInterval: DEFAULT_POLLING_INTERVAL
\`\`\`

### 검증 결과

- \`npm run lint\`: 통과했다.

### 사용 흐름

다른 기기에서 수정한 뒤 목록을 열어두면 다음 폴링에서 새 내용을 확인할 수 있다.
`;
  assert.equal(validateWorklogContent(content, "feature/example"), 1);
  assert.equal(validateWorklogContent(content.replaceAll("\n", "\r\n"), "feature/example"), 1);
  assert.throws(() => validateWorklogContent(content.replace("### 검증 결과", "### 확인 예정"), "feature/example"), /검증 결과 절/u);
  assert.throws(() => validateWorklogContent(content.replace("### 변경 사항", "### 참고"), "feature/example"), /변경 사항 절/u);
});

const cli = fileURLToPath(new URL("../worklog.mjs", import.meta.url));
const branch = "feature/example";

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "worklog-workflow-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repository = join(root, "product-api-v2");
  const previous = process.env.BLACKTOKKI_WORKSPACE;
  process.env.BLACKTOKKI_WORKSPACE = repository;
  t.after(() => { if (previous === undefined) delete process.env.BLACKTOKKI_WORKSPACE; else process.env.BLACKTOKKI_WORKSPACE = previous; });
  const plugin = join(repository, ".agents/plugins/blacktokki-agent-plugin");
  mkdirSync(join(repository, "src"), { recursive: true });
  mkdirSync(plugin, { recursive: true });
  const git = (...args) => execFileSync("git", ["-C", repository, ...args], { encoding: "utf8", stdio: "pipe" });
  git("init", "-b", "main");
  git("config", "user.email", "test@example.invalid");
  git("config", "user.name", "Harness Test");
  writeFileSync(join(repository, "src", "app.py"), "value = 1\n");
  writeFileSync(join(repository, ".gitignore"), "/.agents/plugins/blacktokki-agent-plugin/data/worklogs/\n/.agents/plugins/blacktokki-agent-plugin/data/metric/\n");
  git("add", "src/app.py", ".gitignore");
  git("commit", "-qm", "Initial source");
  git("checkout", "-b", branch);
  const central = join(plugin, "data", "worklogs"), worklogs = join(central, "product-api-v2");
  const path = join(worklogs, worklogFilename(branch));
  return { root, repository, plugin, central, worklogs, path, git };
}

function document(changes) {
  return `# Worklog: ${branch}\n\n## 2026-09-23 값 수정\n\n값 처리 경계를 수정했다.\n\n### 변경 사항\n\n${changes.map((path) => `- \`${path}\`: 값 처리를 수정했다.`).join("\n")}\n\n### 검증 결과\n\n- 집중 테스트를 실행했다.\n`;
}

function writeWorklog(f, changes) {
  mkdirSync(f.worklogs, { recursive: true });
  writeFileSync(f.path, document(changes));
}

test("worklog CLI는 특수문자가 있는 실제 브랜치의 파일명을 보존한다", async (t) => {
  const f = fixture(t);
  const selected = "feature/한글,50%#값+(검증)";
  f.git("checkout", "-b", selected);
  const expected = join(f.worklogs, "feature__한글,50%#값+(검증).md");
  mkdirSync(f.worklogs, { recursive: true });
  writeFileSync(expected, document(["src/app.py"]).replace(`# Worklog: ${branch}`, `# Worklog: ${selected}`));
  const target = JSON.parse(execFileSync(process.execPath, [cli, "path", f.repository], { encoding: "utf8" }));
  assert.equal(target.path, expected);
  assert.equal((await validateWorklog(f.repository)).entries, 1);
});

test("본문 키워드 링크는 원문과 기록 형식을 유지하며 같은 파일·다른 브랜치의 작업으로 이동한다", async (t) => {
  const f = fixture(t);
  writeWorklog(f, ["src/app.py"]);
  const filename = worklogFilename("feature/한글,50%#값+(검증)");
  const href = encodeURIComponent(filename).replaceAll("(", "%28").replaceAll(")", "%29");
  writeFileSync(join(f.worklogs, filename), "# Worklog: feature/한글,50%#값+(검증)\r\n\r\n## 2026-09-22 정책 (정리)\r\n\r\n기존 정책이다.\r\n\r\n## 2026-09-22 정책 (정리)\r\n\r\n정책을 보완했다.\r\n\r\n## 2026-09-22 `worklog_metadata_case` 보존\r\n");
  const original = document(["src/app.py"]);
  const linked = original.replace("값 처리 경계를 수정했다.", `값 처리 [경계](#2026-09-23-값-수정)를 [수정](${href}#2026-09-22-정책-정리-1)했다.`);
  assert.equal(linked.replace(/\[([^\]]+)\]\([^)]+\)/gu, "$1"), original);
  assert.equal(validateWorklogContent(linked, branch), 1);
  writeFileSync(f.path, linked);
  assert.equal((await validateWorklog(f.repository)).links, 2);
  assert.equal(await validateWorklogLinks(`[보존](${href}#2026-09-22-worklog_metadata_case-보존)`, f.path), 1);
  assert.equal(readFileSync(f.path, "utf8"), linked);
});

test("본문 링크 검사는 예시·인라인 코드·이미지·외부 URL·frontmatter를 따라가지 않는다", async (t) => {
  const f = fixture(t);
  writeWorklog(f, ["src/app.py"]);
  const missing = "[없는 항목](missing.md#missing)";
  const content = `---\nexample: '${missing}'\n---\n${document(["src/app.py"])}\n\`\`\`markdown\n${missing}\n\`\`\`\n\n~~~~markdown\n${missing}\n~~~\n${missing}\n~~~~\n\n    ${missing}\n\n\`${missing}\`\n\n\`\`코드 \` ${missing}\`\`\n\n!${missing}\n\n\\${missing}\n\n[외부](https://example.invalid/page.md#missing)\n\n![이미지](cover.png)\n`;
  assert.equal(await validateWorklogLinks(content, f.path), 0);
});

test("title·괄호·angle 목적지·코드 표시명·참조형 링크도 실제 파일과 앵커를 확인한다", async (t) => {
  const f = fixture(t);
  writeWorklog(f, ["src/app.py"]);
  writeFileSync(join(f.worklogs, "guide (공통).md"), "# 안내\n\n## 공통 조회\n");
  const href = "guide%20(공통).md#공통-조회";
  const content = `# 문서

[일반](<${href}> "설명")
[\`공통 조회\`](guide%20%28공통%29.md#공통-조회 '설명')
[균형](${href} (설명))
[참조][공 통] [축약][] [단축]

## [공통 조회][제목]

[제목 이동](#공통-조회)

[공 통]: <${href}> "설명"
[축약]: ${href}
[단축]:
  <${href}>
  "여러 줄 정의"
[제목]: ${href}

[정의 없는 표현] [ ]
`;
  assert.equal(await validateWorklogLinks(content, f.path), 8);
  await assert.rejects(validateWorklogLinks(`[참조][대상]\n\n[대상]: ${href.replace("공통-조회", "없는-제목")} "설명"`, f.path), /앵커/u);
  await assert.rejects(validateWorklogLinks("[참조][대상]\n\n[대상]: missing.md", f.path), /ENOENT/u);
});

test("다른 링크 표기와 목록 본문 들여쓰기로 worklogs 경계 검사를 우회할 수 없다", async (t) => {
  const f = fixture(t);
  writeWorklog(f, ["src/app.py"]);
  const href = "../../../AGENTS.md";
  for (const content of [
    `[검토](${href} "설명")`,
    `[검토](<${href}> '설명')`,
    `[\`검토\`](${href})`,
    `[검토][대상]\n\n[대상]: ${href} "설명"`,
    `[검토][]\n\n[검토]: ${href}`,
    `[검토]\n\n[검토]: ${href}`,
    `> [대상]: ${href}\n\n[설명][대상]`,
    `- 항목\n    [검토](${href} "설명")`,
    `1. 항목\n    [검토](${href})`,
    `- 항목\n  \t[검토](${href})`,
    `- 상위 항목\n    - 하위 항목\n        [검토](${href})`,
    `\\![검토](${href})`,
    `[바깥 [검토](${href})]`,
    `> ~~~md\n> 코드 예시\n\n[실제](${href})`,
    `\`불완전한 코드\n\n[실제](${href})\n\n별도 문단의 \``,
  ]) await assert.rejects(validateWorklogLinks(content, f.path), /worklogs 범위/u);
});

test("확장 링크 구문도 전체 코드 예시·이미지·외부 URL에서는 검사하지 않는다", async (t) => {
  const f = fixture(t);
  writeWorklog(f, ["src/app.py"]);
  const missing = '[`예시`](missing.md "설명")';
  const content = `\`\`${missing}\`\`

\`코드 시작
[코드 정의]: missing.md
[코드 정의]
코드 끝\`

    ${missing}

- 목록 항목

      ${missing}

\`\`\`markdown
[예시][대상]
[대상]: missing.md
\`\`\`

> ~~~markdown
> [예시](missing.md)
> ~~~

![\`이미지\`](missing.png "설명")
![참조 이미지][이미지]
[이미지]: missing.png

[외부](<https://example.invalid/page.md> "설명")
[외부 참조][외부]
[외부]: https://example.invalid/page.md
`;
  assert.equal(await validateWorklogLinks(content, f.path), 0);
  assert.equal(await validateWorklogLinks("- ~~~md\n  [코드 예시](missing.md)\n  ~~~\n\n[실제](feature__example.md)", f.path), 1);
});

test("읽지 못하는 링크 구문과 HTML 링크는 명시적인 오류를 낸다", async (t) => {
  const f = fixture(t);
  writeWorklog(f, ["src/app.py"]);
  for (const content of [
    '[대상](guide.md "끝나지 않은 설명)',
    "[대상](<guide.md)",
    "[대상][참조]\n\n[참조]: guide.md 지원하지않는꼬리",
    '<a href="../../../AGENTS.md">검토</a>',
    "[[검토](../../../AGENTS.md)](feature__example.md)",
    "[[검토][안쪽]](feature__example.md)\n\n[안쪽]: ../../../AGENTS.md",
  ]) await assert.rejects(validateWorklogLinks(content, f.path), /지원하지 않/u);
});

test("본문 링크의 없는 파일·변경된 제목·잘못된 앵커는 validate와 check에서 실패한다", async (t) => {
  const f = fixture(t);
  writeWorklog(f, ["src/app.py"]);
  writeFileSync(join(f.repository, "src", "app.py"), "value = 2\n");
  for (const href of ["missing.md", "missing.md#2026-09-23-값-수정", "#2026-09-23-바뀐-제목", "#없는-제목", "#", "#%ZZ"]) {
    writeFileSync(f.path, document(["src/app.py"]).replace("값 처리 경계를 수정했다.", `값 처리 [경계](${href})를 수정했다.`));
    await assert.rejects(validateWorklog(f.repository), /ENOENT|앵커|인코딩/u);
    await assert.rejects(checkWorklogCoverage(f.repository), /ENOENT|앵커|인코딩/u);
  }
});

// Windows에서 관리자 권한 없이도 파일 링크와 디렉터리 정션 경계를 검증한다.
const fileLink = process.platform === "win32" ? linkSync : symlinkSync;

test("본문 링크는 worklogs 밖이나 링크를 통해 연결할 수 없다", async (t) => {
  const f = fixture(t);
  writeWorklog(f, ["src/app.py"]);
  for (const href of ["../../metric/main.json", "../../../docs/guide.md", "../../../outside.md#entry", "../../../outside.md", "/tmp/outside.md#entry", "..%2F..%2F..%2Foutside.md#entry"]) {
    await assert.rejects(validateWorklogLinks(`[경계](${href})`, f.path), /worklogs|상대 경로/u);
  }
  const outside = join(f.root, "outside.md");
  writeFileSync(outside, "# Worklog: other\n\n## 2026-09-22 이전 작업\n");
  fileLink(outside, join(f.worklogs, "redirected.md"));
  await assert.rejects(validateWorklogLinks("[이전](redirected.md#2026-09-22-이전-작업)", f.path), /실제 파일/u);
  symlinkSync(f.worklogs, join(f.worklogs, "product-api-v1"), "junction");
  await assert.rejects(validateWorklogLinks("[이전](product-api-v1/redirected.md#2026-09-22-이전-작업)", f.path), /실제 디렉터리/u);
});

test("공개 문서와 로컬 기록의 링크는 각 문서 루트에서만 검증한다", async (t) => {
  const f = fixture(t);
  writeWorklog(f, ["src/app.py"]);
  const docs = join(f.plugin, "docs"), decisions = join(docs, "decisions", "nested");
  mkdirSync(decisions, { recursive: true });
  const path = join(decisions, "guide.md");
  const content = "# 공통 규칙\n\n## Decision\n\n## Decision\n\n### 세부 기준\n";
  writeFileSync(path, content);
  mkdirSync(join(f.worklogs, "references"));
  writeFileSync(join(f.worklogs, "references/guide.md"), content);
  assert.equal(await validateWorklogLinks(`${document(["src/app.py"])}\n[문서](references/guide.md) [결정](references/guide.md#decision-1) [제목](#변경-사항)`, f.path), 3);
  assert.equal(await validateDocsLinks(`${content}\n[결정](guide.md#decision-1) [기준](#세부-기준)`, path, docs), 2);
  await assert.rejects(validateDocsLinks("[작업](../../../data/worklogs/product-api-v2/feature__example.md)", path, docs), /docs 범위/u);
  await assert.rejects(validateWorklogLinks("[문서](../../../docs/decisions/nested/guide.md)", f.path), /worklogs 범위/u);
  await assert.rejects(validateDocsLinks(`${content}\n[없는 제목](#없는-기준)`, path, docs), /앵커/u);
  await assert.rejects(validateDocsLinks("[문서](guide.md#decision-2)", path, docs), /앵커/u);
});

test("docs 밖의 삽입 문서와 중간 경로·문서의 심볼릭 링크를 거부한다", async (t) => {
  const f = fixture(t);
  writeWorklog(f, ["src/app.py"]);
  const docs = join(f.plugin, "docs"), outside = join(f.plugin, "README.md");
  writeFileSync(outside, "# 사용법\n");
  await assert.rejects(validateDocsLinks("내용", outside, docs), /docs 범위/u);
  mkdirSync(docs);
  fileLink(f.path, join(docs, "source.md"));
  await assert.rejects(validateDocsLinks("내용", join(docs, "source.md"), docs), /실제 파일/u);
  mkdirSync(join(docs, "decisions"));
  unlinkSync(join(docs, "source.md"));
  symlinkSync(f.worklogs, join(docs, "decisions", "redirected"), "junction");
  const source = join(docs, "index.md");
  writeFileSync(source, "# Index\n");
  await assert.rejects(validateDocsLinks("[작업](decisions/redirected/feature__example.md)", source, docs), /실제 디렉터리/u);
});

test("기존 링크·제목·파일 확장자와 무관하게 docs 밖 로컬 링크를 거부한다", async (t) => {
  const f = fixture(t);
  writeWorklog(f, ["src/app.py"]);
  const docs = join(f.plugin, "docs"), directory = join(docs, "decisions");
  mkdirSync(directory, { recursive: true });
  const path = join(directory, "policy.md");
  const previous = "# 정책\n\n[작업 방안 검토](../../skills/review-work-approach/SKILL.md)\n";
  writeFileSync(path, previous);
  await assert.rejects(validateDocsLinks(previous, path, docs, previous), /docs 범위/u);
  for (const href of ["../../README.md", "../../scripts/worklog.mjs", "../../rules/config.json", "../../skills/", "/tmp/outside.txt", "file:///tmp/outside.md", "file%3A///tmp/outside.md", "C:/outside.md"]) {
    for (const prefix of ["", "## "]) {
      await assert.rejects(validateDocsLinks(`# 정책\n\n${prefix}[기존 링크](${href})\n`, path, docs), /docs 범위|상대 경로/u);
    }
  }
  writeFileSync(join(docs, "config.json"), "{}\n");
  assert.equal(await validateDocsLinks("[정책](policy.md) [설정](../config.json)", path, docs), 2);
});

test("worklog 대조는 현재 미커밋 staged·unstaged·untracked 소스만 검사한다", async (t) => {
  const f = fixture(t);
  writeFileSync(join(f.repository, "README.md"), "Documentation\n");
  assert.equal((await checkWorklogCoverage(f.repository)).reason, "NO_UNCOMMITTED_SOURCE_CHANGES");

  writeFileSync(join(f.repository, "src", "app.py"), "value = 2\n");
  writeFileSync(join(f.repository, "src", "staged.sh"), "exit 0\n");
  f.git("add", "src/staged.sh");
  writeFileSync(join(f.repository, "src", "new.ts"), "export const value = 2;\n");
  writeWorklog(f, ["src/app.py", "src/new.ts"]);
  await assert.rejects(checkWorklogCoverage(f.repository), /src\/staged\.sh/u);
  writeWorklog(f, ["src/app.py", "src/new.ts", "src/staged.sh"]);
  const result = await checkWorklogCoverage(f.repository);
  assert.equal(result.status, "OK");
  assert.deepEqual(result.changedFiles, ["src/app.py", "src/new.ts", "src/staged.sh"]);
  assert.equal(result.path, f.path);

  const pathResult = spawnSync(process.execPath, [cli, "path", f.repository], { encoding: "utf8" });
  assert.equal(pathResult.status, 0, pathResult.stderr);
  assert.equal(JSON.parse(pathResult.stdout).path, f.path);

  f.git("add", "src");
  f.git("commit", "-qm", "Update source");
  unlinkSync(f.path);
  assert.equal((await checkWorklogCoverage(f.repository)).status, "SKIPPED");
  await assert.rejects(checkWorklogCoverage(f.repository, "main"), /현재 checkout 브랜치/u);
});

test("새 clone에 로컬 worklog가 없어도 이미 커밋된 브랜치 소스는 요구하지 않는다", async (t) => {
  const f = fixture(t);
  writeFileSync(join(f.repository, "src", "app.py"), "value = 2\n");
  f.git("commit", "-qam", "Committed branch source");
  const clone = join(f.root, "fresh", "product-api-v2");
  mkdirSync(join(f.root, "fresh"));
  execFileSync("git", ["clone", "-q", f.repository, clone], { stdio: "pipe" });
  assert.equal((await checkWorklogCoverage(clone)).reason, "NO_UNCOMMITTED_SOURCE_CHANGES");
});

test("소스와 .agents 변경을 브랜치 문서 한 개에서 대조하고 폐지한 옵션을 거부한다", async (t) => {
  const f = fixture(t);
  const source = ".agents/skills/example.mjs";
  mkdirSync(join(f.repository, ".agents", "skills"), { recursive: true });
  writeFileSync(join(f.repository, source), "export const value = 1;\n");
  writeWorklog(f, [source]);
  for (const command of ["path", "validate", "check", "metadata"]) {
    const result = spawnSync(process.execPath, [cli, command, f.repository, "--harness"], { encoding: "utf8" });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /지원하지 않는 옵션/u);
  }
  assert.equal((await checkWorklogCoverage(f.repository)).path, f.path);
  writeFileSync(join(f.repository, "src", "app.py"), "value = 2\n");
  await assert.rejects(checkWorklogCoverage(f.repository), /src\/app.py/u);
  writeWorklog(f, ["src/app.py"]);
  await assert.rejects(checkWorklogCoverage(f.repository), /\.agents\/skills\/example.mjs/u);
  writeWorklog(f, [source, "src/app.py"]);
  const result = await checkWorklogCoverage(f.repository);
  assert.equal(result.path, f.path);
  assert.deepEqual(result.changedFiles, [source, "src/app.py"]);
});

test("원본의 저장소별 기록 폴더를 직접 연결하면 작업 트리와 문서 링크를 원본 기준으로 검증한다", async (t) => {
  const f = fixture(t);
  const tree = join(f.root, "task");
  f.git("checkout", "main");
  f.git("worktree", "add", tree, branch);
  writeFileSync(join(tree, "src/app.py"), "value = 2\n");
  writeWorklog(f, ["src/app.py"]);
  writeFileSync(join(f.worklogs, "guide.md"), "# Guide\n");
  writeFileSync(f.path, document(["src/app.py"]) + "- [기준](guide.md#guide)\n");
  const central = join(f.root, ".agents/plugins/blacktokki-agent-plugin/data/worklogs");
  mkdirSync(central, { recursive: true });
  const alias = join(central, "product-api-v2");
  symlinkSync(process.platform === "win32" ? f.worklogs : relative(central, f.worklogs), alias, "junction");
  const run = (action) => JSON.parse(execFileSync(process.execPath,
    [cli, action, tree, "--workspace", f.root], { encoding: "utf8" }));
  assert.equal(run("path").path, f.path);
  assert.equal(run("validate").links, 1);
  assert.deepEqual(run("check").changedFiles, ["src/app.py"]);
  assert.equal(worklogTarget(f.repository, "main", f.root).path, join(f.worklogs, "main.md"));
  assert.throws(() => readFileSync(join(alias, "main.md")), { code: "ENOENT" });
  const outside = join(f.root, "outside.md");
  renameSync(f.path, outside);
  fileLink(outside, f.path);
  assert.throws(() => worklogTarget(tree, branch, f.root), /실제 파일/u);
});

test("다른 원본의 동명 기록과 연쇄 링크, 끊어진 링크, 원본 쪽 상위 링크는 허용하지 않는다", (t) => {
  const f = fixture(t);
  writeWorklog(f, ["src/app.py"]);
  const central = join(f.root, ".agents/plugins/blacktokki-agent-plugin/data/worklogs");
  mkdirSync(central, { recursive: true });
  const alias = join(central, "product-api-v2");
  const clone = join(f.root, "other/product-api-v2");
  execFileSync("git", ["init", "-q", "-b", "main", clone]);
  const cloneLogs = worklogTarget(clone, "main", clone).path;
  mkdirSync(join(cloneLogs, ".."), { recursive: true });
  const hop = join(f.root, "hop");
  symlinkSync(f.worklogs, hop, "junction");
  for (const target of [join(cloneLogs, ".."), hop, join(f.root, "missing")]) {
    symlinkSync(target, alias, "junction");
    assert.throws(() => worklogTarget(f.repository, branch, f.root), /실제 디렉터리/u);
    unlinkSync(alias);
  }
  renameSync(f.central, join(f.root, "moved"));
  symlinkSync(join(f.root, "moved"), f.central, "junction");
  symlinkSync(f.worklogs, alias, "junction");
  assert.throws(() => worklogTarget(f.repository, branch, f.root), /실제 디렉터리/u);
});

test("중앙 기록 경로의 임의 디렉터리와 파일 심볼릭 링크를 거부한다", async (t) => {
  for (const boundary of ["data", "worklogs", "plugin", "file"]) {
    await t.test(boundary, async (t) => {
      const f = fixture(t);
      writeWorklog(f, ["src/app.py"]);
      const original = boundary === "data" ? join(f.plugin, "data")
        : boundary === "worklogs" ? f.worklogs : boundary === "plugin" ? f.plugin : f.path;
      const redirected = join(f.root, `redirected-${boundary}`);
      renameSync(original, redirected);
      if (boundary === "file") fileLink(redirected, original);
      else symlinkSync(redirected, original, "junction");
      await assert.rejects(validateWorklog(f.repository), /실제 디렉터리|실제 파일/u);
      const result = spawnSync(process.execPath, [cli, "metadata", f.repository], { encoding: "utf8" });
      assert.equal(result.status, 2, result.stdout);
      assert.match(result.stderr, /실제 디렉터리|실제 파일/u);
    });
  }
});

test("중앙 기록과 지표는 대상 Git 변경 파일에 포함되지 않는다", async (t) => {
  const f = fixture(t);
  writeWorklog(f, ["src/app.py"]);
  writeFileSync(join(f.worklogs, "private-source.mjs"), "export const recorded = true;\n");
  mkdirSync(join(f.plugin, "data/metric"), { recursive: true });
  writeFileSync(join(f.plugin, "data/metric/feature__example.json"), "{}\n");
  assert.equal(f.git("ls-files", "--others", "--exclude-standard"), "");
  assert.equal((await checkWorklogCoverage(f.repository)).status, "SKIPPED");
});

test("linked worktree의 metadata CLI는 원본 중앙 기록을 갱신하고 본문을 보존한다", async (t) => {
  const f = fixture(t);
  f.git("checkout", "main");
  const linked = join(f.root, "task-tree");
  f.git("worktree", "add", linked, branch);
  writeWorklog(f, ["src/app.py"]);
  const sessions = join(f.root, "session-source");
  mkdirSync(join(sessions, "sessions"), { recursive: true });
  const rows = [
    { type: "session_meta", payload: { id: "linked-session", cwd: linked, source: "vscode", git: { branch } } },
    { type: "event_msg", timestamp: "2026-09-23T00:00:00Z", payload: { type: "task_started", turn_id: "one" } },
    { type: "response_item", timestamp: "2026-09-23T00:00:00Z", payload: { type: "message", id: "message-one", role: "user", content: [{ type: "input_text", text: "집계" }] } },
    { type: "event_msg", timestamp: "2026-09-23T00:00:05Z", payload: { type: "task_complete", turn_id: "one" } },
  ];
  writeFileSync(join(sessions, "sessions", "linked.jsonl"), rows.map(JSON.stringify).join("\n"));
  const result = spawnSync(process.execPath, [cli, "metadata", linked, sessions], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).files, 1);
  assert.equal(worklogTarget(linked).path, f.path);
  const content = readFileSync(f.path, "utf8");
  assert.match(content, /sessions: 1\n      input_messages: 1\n      input_message_bytes: 6/u);
  assert.match(content, /total_work_time_ms: 5000/u);
  const metrics = JSON.parse(readFileSync(join(f.plugin, "data/metric/feature__example.json"), "utf8")).worklog_metrics;
  assert.equal(metrics.dates["2026-09-23"].total_work_time_ms, 5000);
  assert.equal(content.slice(content.indexOf("# Worklog:")), document(["src/app.py"]));
  assert.throws(() => readFileSync(join(linked, ".agents/plugins/blacktokki-agent-plugin/data/metric/feature__example.json")), { code: "ENOENT" });
});

test("기록 폴더는 공백과 특수문자를 포함한 Git 원본 이름을 그대로 사용한다", (t) => {
  const f = fixture(t);
  const names = ["New App.v2", "metric", "_reports", "progress%25"];
  for (const name of names) {
    const repository = join(f.root, name);
    execFileSync("git", ["init", "-q", "-b", "main", repository]);
    const record = worklogTarget(repository, branch, f.root).path;
    assert.equal(record, join(f.root, ".agents/plugins/blacktokki-agent-plugin/data/worklogs", name, "feature__example.md"));
    mkdirSync(join(record, ".."), { recursive: true });
    writeFileSync(record, document(["src/app.py"]));
  }
  const sessions = join(f.root, "session-source");
  mkdirSync(sessions);
  const result = execFileSync(process.execPath, [cli, "metadata", f.root, sessions, "--workspace", f.root], { encoding: "utf8" });
  assert.equal(JSON.parse(result).files, names.length);
  const json = join(f.root, ".agents/plugins/blacktokki-agent-plugin/data/metric/feature__example.json");
  assert.deepEqual(JSON.parse(readFileSync(json, "utf8")).worklog_metrics.repositories["2026-09-23"], [...names].sort());
});
