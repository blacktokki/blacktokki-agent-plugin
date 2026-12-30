import assert from "node:assert/strict";
import { lstat, readFile, readdir, realpath } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import test from "node:test";
import { validateDocsLinks } from "../worklog.mjs";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const skillRoot = join(root, "skills");
const externalSkills = ["adr-skill", "harness-diagnostics", "open-code-review-delegate", "software-architecture"];
const builtInSkills = [
  "commit-title",
  "review-work-approach",
  "open-code-review-custom",
  "make-weekly-summary",
].sort();
const skillNames = [...builtInSkills, ...externalSkills].sort();

test("스킬 디렉터리와 로컬 문서 참조는 실제 로드 가능한 자원으로 연결된다", async () => {
  const discovered = (await readdir(skillRoot, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  assert.deepEqual(discovered.filter((name) => !externalSkills.includes(name)), builtInSkills);
  for (const name of builtInSkills) {
    const directory = join(skillRoot, name);
    const content = await readFile(join(directory, "SKILL.md"), "utf8");
    for (const [, called] of content.matchAll(/\$([a-z][a-z0-9-]*)/gu)) {
      assert.ok(skillNames.includes(called), name + " -> " + called);
    }
    for (const link of content.matchAll(/\]\(([^)]+\.md)\)/gu)) {
      const target = resolve(directory, link[1]);
      assert.ok(target.startsWith(root + sep), link[1]);
      assert.equal((await lstat(target)).isFile(), true, `${name}: ${link[1]}`);
    }
  }
});

test("README 흐름도는 스킬 이름을 한 줄에 표시할 폭을 확보하고 외부 스킬을 구분한다", async () => {
  const readme = (await readFile(join(root, "README.md"), "utf8")).replaceAll("\r\n", "\n");
  const block = readme.match(/^```mermaid\n([\s\S]*?)^```/mu)?.[1] ?? "";
  const chart = block.match(/^flowchart\b([\s\S]*)/mu)?.[1];
  assert.ok(chart, "README에 스킬 흐름도가 필요합니다");
  assert.match(block, /^  htmlLabels: false$/mu);
  // 긴 외부 스킬 이름이 기본 폭 200px에서 하이픈을 기준으로 줄바꿈된다.
  assert.ok(Number(block.match(/^    wrappingWidth: (\d+)$/mu)?.[1]) >= 300);
  // 연결선 끝의 인라인 선언도 포함하고 자료원 원통 [(...)]과 하위 프로세스 [[...]]는 제외한다.
  const labels = [...chart.matchAll(/\b[\w-]+\[(?!\(|\[)([^\]]*)\]/gu)]
    .map(([, label]) => label.replace(/^"(.*)"$/su, "$1"));
  const externalLabels = externalSkills.map((name) => "(외부) " + name);
  assert.deepEqual(labels.sort(), [...builtInSkills, ...externalLabels].sort());
  assert.ok(chart.includes('implementation(["사용자가 요청한 소스 수정"])'), "소스 수정 단계는 캡슐형으로 표시하세요");
  assert.ok(chart.includes('implementation -.-> worklog[["write-worklog"]]'));
  assert.ok(chart.includes('worklog -.-> logs[("작업 기록")]'));
  assert.doesNotMatch(chart, /worklog_(?:path|validate|check)/u);
});

async function authoredFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    assert.equal(entry.isSymbolicLink(), false, join(directory, entry.name));
    if (join(directory, entry.name) === join(root, ".codex", "config.toml")) continue;
    if (entry.isDirectory()) {
      if ([skillRoot, join(root, ".agents/skills")].includes(directory) && (externalSkills.includes(entry.name) || entry.name.startsWith(".install-"))) continue;
      const plugin = join(root, ".agents/plugins/blacktokki-agent-plugin");
      if (join(directory, entry.name) === join(plugin, "data")) continue;
      if (["node_modules", ".git"].includes(entry.name)) continue;
      files.push(...await authoredFiles(join(directory, entry.name)));
    } else if (entry.isFile()) {
      files.push(join(directory, entry.name));
    }
  }
  return files;
}

test("하네스 scripts와 lib는 mjs로 구현하고 Python 파일을 두지 않는다", async () => {
  const files = await authoredFiles(join(root, "scripts"));
  assert.deepEqual(files.filter((path) => /\.(?:py|pyc)$/u.test(path)), []);
});

test("하네스 실행 소스와 에이전트 지침은 특정 제품에 의존하지 않는다", async () => {
  const productSpecificName = String.fromCodePoint(67, 111, 100, 101, 120);
  const pattern = new RegExp(productSpecificName, "iu");
  const authoredPaths = await authoredFiles(root);
  const allowedProductSpecificPaths = new Set([
    join(root, "scripts", "worklog-metadata.mjs"),
    join(root, "scripts", "lib", "worklog-lib.mjs"),
  ]);
  for (const path of authoredPaths) {
    if (path === join(root, "README.md") || path.startsWith(join(root, "scripts", "__tests__") + sep)
        || allowedProductSpecificPaths.has(path)) continue;
    let text = await readFile(path, "utf8");
    // 이전 설치의 로컬 설정이 추적되지 않도록 제외한 경로만 허용한다.
    if (path === join(root, ".gitignore")) text = text.replace("/.codex/config.toml", "");
    if (path === join(root, "rules", "external-skills.json")) {
      // 외부 원본의 파일명은 플러그인이 지정한 실행 환경이 아니다. 출처·설치 설정은 그대로 검사한다.
      const pins = JSON.parse(text);
      for (const pin of Object.values(pins)) {
        if (!pin.sourceSha256) continue;
        for (const [file, digest] of Object.entries(pin.sourceSha256)) {
          assert.match(file, /^scripts\/[a-z0-9_-]+\.[a-z]+$/u);
          assert.match(digest, /^[0-9a-f]{64}$/u);
        }
        delete pin.sourceSha256;
      }
      text = JSON.stringify(pins);
    }
    assert.doesNotMatch(text, pattern, path);
  }
});

test("하네스 문서는 모호한 합의 용어 대신 구체적인 규칙·명세·범위를 사용한다", async () => {
  const koreanTerm = String.fromCodePoint(44228, 50557);
  const englishTerm = ["con", "tract"].join("");
  const pattern = new RegExp(`${koreanTerm}|${englishTerm}`, "iu");
  const authoredPaths = await authoredFiles(root);

  for (const path of authoredPaths) {
    if (path.endsWith("/LICENSE")) continue;
    assert.doesNotMatch(await readFile(path, "utf8"), pattern, path);
  }
});

test("하네스 개발 지침은 변경 전후의 엔지니어링 타당성 검토를 요구한다", async () => {
  const agents = await readFile(join(root, "AGENTS.md"), "utf8");

  assert.match(agents, /작업 전·후에 하네스 엔지니어링 타당성 검토/u);
  assert.match(agents, /문맥 의존 의미 판단은 스킬·정책/u);
  assert.match(agents, /결정적 형식과 안전 경계는 규칙·스크립트/u);
  assert.match(agents, /의미 회귀는 `evals\/`/u);
  assert.match(agents, /원본 Git 저장소 범위/u);
  assert.match(agents, /scheduler·재시도·checkpoint와 실행 제어 상태는 플러그인 범위에서 제외/u);
  assert.match(agents, /`타당`, `조건부 타당`, `부적합`/u);
  assert.match(agents, /실행 경계와 남은 위험/u);
  assert.match(agents, /현재 채팅의 완료 응답으로만 보고/u);
});

test("Agent Plugins 1.0.0의 루트 manifest 하나로 패키지를 노출한다", async () => {
  const manifest = JSON.parse(await readFile(join(root, "plugin.json"), "utf8"));
  assert.equal(manifest.$schema, "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json");
  assert.equal(manifest.name, "blacktokki-agent-plugin");
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/u);
  const keys = ["$schema", "name", "version", "description", "author", "homepage", "repository", "license", "keywords", "extensions"];
  for (const key of Object.keys(manifest)) assert.ok(keys.includes(key), key);
  assert.equal(manifest.extensions["com.openai"].hooks, undefined);
  const mcp = JSON.parse(await readFile(join(root, "mcp.json"), "utf8"));
  assert.equal(mcp.$schema, "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json");
  for (const path of ["hooks", ".mcp.json", ".codex-plugin", ".app.json"]) {
    await assert.rejects(lstat(join(root, path)), { code: "ENOENT" });
  }
  const marketplace = JSON.parse(await readFile(join(root, ".agents", "plugins", "marketplace.json"), "utf8"));
  assert.equal(marketplace.name, "blacktokki");
  assert.equal(marketplace.interface.displayName, "Blacktokki");
  assert.equal(marketplace.plugins.length, 1);
  assert.equal(marketplace.plugins[0].name, manifest.name);
  assert.deepEqual(marketplace.plugins[0].source, { source: "local", path: "./" });
});

test("배포하는 내장 스킬은 유효한 최소 frontmatter와 UI metadata를 가진다", async () => {
  assert.ok(builtInSkills.length > 0);
  for (const name of builtInSkills) {
    const content = await readFile(join(skillRoot, name, "SKILL.md"), "utf8");
    const match = content.replaceAll("\r\n", "\n").match(/^---\n([\s\S]*?)\n---/u);
    assert.ok(match, `${name}: frontmatter`);
    const lines = match[1].split("\n");
    assert.match(name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/u);
    assert.ok(name.length <= 64);
    for (const line of lines.filter((line) => !line.startsWith(" "))) {
      assert.match(line, /^(?:name|description|license|compatibility|metadata|allowed-tools):/u, name);
    }
    const description = match[1].match(/^description: (.+(?:\n +.+)*)/mu)?.[1].replace(/^[>|]/u, "").trim();
    assert.ok(description && description.length <= 1024, name);
    assert.equal(lines[0], `name: ${name}`, `${name}: directory and skill name`);
    assert.match(lines[1], /^description: .+/u, `${name}: description`);

    const metadata = await readFile(join(skillRoot, name, "agents", "openai.yaml"), "utf8");
    assert.doesNotMatch(metadata, /dependencies:|mcp/iu);
    assert.match(metadata, /^interface:\r?\n/u, `${name}: interface`);
    assert.match(metadata, /^  display_name: "Blacktokki [가-힣].+"$/mu, `${name}: display_name`);
    assert.match(metadata, /^  short_description: .+/mu, `${name}: short_description`);
    assert.match(metadata, /^  default_prompt: .+/mu, `${name}: default_prompt`);
    assert.match(metadata, new RegExp(`\\$${name}`, "u"), `${name}: prompt invocation`);
  }
});

test("작업 방안 검토는 착수 정책과 설계 및 ADR 스킬을 참조한다", async () => {
  const name = "review-work-approach";
  const directory = join(skillRoot, name);
  const entry = await readFile(join(directory, "SKILL.md"), "utf8");
  const reference = "references/development-readiness.md";
  assert.ok(entry.includes(`](${reference})`));
  const policy = await readFile(join(directory, reference), "utf8");
  assert.match(policy, /검토 불가/u);
  assert.match(policy, /NO-GO/u);
  assert.ok(entry.includes("`software-architecture`"));
  assert.ok(entry.includes("`adr-skill`"));
  const review = await readFile(join(skillRoot, "open-code-review-custom/SKILL.md"), "utf8");
  assert.ok(review.includes("`open-code-review-delegate`"));
});

test("외부 원본은 개발 저장소에서 무시하고 커밋 제목 추천은 외부 스킬을 준비하지 않는다", async () => {
  const pins = JSON.parse(await readFile(join(root, "rules/external-skills.json"), "utf8"));
  const exclusions = (await readFile(join(root, ".gitignore"), "utf8")).split(/\r?\n/u);
  assert.deepEqual(Object.keys(pins).sort(), externalSkills);
  for (const name of externalSkills) {
    assert.match(pins[name].commit, /^[0-9a-f]{40}$/u);
    assert.ok(exclusions.includes("/.agents/skills/" + name + "/"));
  }
  for (const name of builtInSkills) {
    const content = await readFile(join(skillRoot, name, "SKILL.md"), "utf8");
    if (name === "commit-title") {
      assert.doesNotMatch(content, /ensure-skills\.mjs|npx skills add/u);
    } else {
      assert.ok(content.includes("scripts/ensure-skills.mjs REPOSITORY --workspace WORKSPACE"), name);
    }
  }
});

test("주간 요약은 작업·저장소·브랜치 순서의 진행 표와 일별 시간 자료를 사용한다", async () => {
  const directory = join(skillRoot, "make-weekly-summary");
  const skill = await readFile(join(directory, "SKILL.md"), "utf8");
  const prompt = await readFile(join(directory, "agents/openai.yaml"), "utf8");
  assert.doesNotMatch(skill + prompt, /하네스|--harness|metric\/daily\//u);
  assert.ok(skill.includes("WORKSPACE/.agents/plugins/blacktokki-agent-plugin/data/worklogs/<저장소명>/"));
  assert.ok(skill.includes("WORKSPACE/.agents/plugins/blacktokki-agent-plugin/data/metric/<브랜치>.json"));
  assert.ok(skill.includes("worklog_metrics.workspace_totals"));
  assert.match(skill, /YAML.*한 번만/u);
  const label = "작업명 · 저장소명 · 브랜치명";
  assert.ok(skill.includes(label) && prompt.includes(label));
  assert.match(skill, /작업명, 저장소명, 브랜치명 순으로 오름차순 정렬/u);
  const combined = "품절 상품 조회 · product-api-v2 · feature/a & feature/b";
  assert.ok(skill.includes(combined));
  assert.ok((await readFile(join(root, "README.md"), "utf8")).includes(combined));
  const progress = skill.split("### 작업 진행")[1].split("### worklog_metrics")[0];
  const rows = progress.split(/\r?\n/u).filter((line) => line.startsWith("|")).slice(2);
  assert.deepEqual(rows.map((row) => row.split("|")[1].trim()), [
    "{작업명} · {저장소A} · {브랜치명}",
    "{작업명} · {저장소B} · {브랜치명}",
  ]);
  const table = skill.split("### worklog_metrics")[1].split(/\r?\n/u).filter((line) => line.startsWith("|"));
  assert.equal(table.length, 10);
  assert.match(skill, /\| `input_message_bytes` .*?\r?\n\| `agent_questions` /u);
  assert.deepEqual(table.slice(3, 7).map((line) => line.split("|")[1].trim()),
    ["입력 메시지 수", "입력량(byte)", "에이전트 질문 수", "파일 첨부 수"]);
  assert.ok(table[0].startsWith("| 지표 | 총합 | {저장소A} | {저장소B} | {날짜1} |"));
  for (const row of table) assert.equal(row.split("|").length - 2, 11);
});

test("플러그인은 업무 스킬의 단일 원본을 소유한다", async () => {
  for (const name of builtInSkills) {
    const source = join(skillRoot, name);
    assert.equal((await lstat(source)).isDirectory(), true, `${name}: source directory`);
    assert.equal((await lstat(source)).isSymbolicLink(), false, `${name}: source is not symlink`);
    assert.equal(resolve(await realpath(source), "../.."), root, `${name}: PLUGIN_ROOT`);
  }
});

test("동봉 ADR의 내부 링크는 로컬 작업 기록 없이 열려야 한다", async () => {
  const docs = join(root, "docs");
  const decisions = join(docs, "decisions");
  for (const name of await readdir(decisions)) {
    if (!name.endsWith(".md")) continue;
    const file = join(decisions, name);
    await validateDocsLinks(await readFile(file, "utf8"), file, docs);
  }
});
