import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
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
  assert.deepEqual(cli.plugins, [{ name: manifest.name, source: "./" }]);
  assert.equal(catalog.plugins[0].name, manifest.name);
  assert.deepEqual(catalog.plugins[0].source, { source: "local", path: cli.plugins[0].source });
});

test("두 범위 모두 플러그인으로 설치하고 저장소별 활성화는 실행 명령으로 한정한다", () => {
  const start = read("README.md").replaceAll("\r\n", "\n").split("## 일반적인 작업 흐름")[0];
  const source = "blacktokki/" + manifest.name;
  assert.equal(manifest.repository, "https://github.com/" + source);
  const destination = ".agents/plugins/" + manifest.name;
  const commands = start.split("\n").filter((line) => line.startsWith("npx "));
  assert.deepEqual(commands, [
    "npx plugins add " + source + " --target codex",
    "npx giget@latest gh:" + source + " " + destination,
  ]);
  const launch = "node " + destination + "/scripts/project-plugin.mjs";
  assert.ok(start.split("\n").includes(launch + " --install"));
  assert.ok(start.split("\n").includes(launch));
  assert.ok(read("AGENTS.md").includes("node " + destination + "/scripts/ensure-skills.mjs ."));
  assert.doesNotMatch(read("README.md"), /scripts\/(?:ensure-skills|worklog)\.mjs/u);
  assert.doesNotMatch(start, /source_type\s*=|npx giget[^\n]*\.agents\/skills\//u);
});

test("Git 압축본은 개발 지침과 테스트를 제외하고 스킬의 실행 파일과 문서 링크를 보존한다", (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "plugin-archive-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const source = join(base, "source"), project = join(base, "project");
  const installed = join(project, ".agents/plugins", manifest.name);
  const env = gitEnvironment();
  const git = (...args) => execFileSync("git", args, { cwd: base, env, stdio: "pipe" });
  git("init", "-q", source);
  git("init", "-q", "-b", "main", project);
  // 로컬 기록이나 내려받은 외부 스킬을 임시 Git 원본에 복사하지 않는다.
  const names = ["make-weekly-summary", "open-code-review-custom", "review-work-approach"];
  for (const path of [".gitattributes", ".agents/plugins/marketplace.json", ".github", "AGENTS.md", "README.md", "docs/decisions", "evals",
    "plugin.json", "hooks", "scripts", "rules", ...names.map((name) => "skills/" + name)]) {
    cpSync(join(root, path), join(source, path), { recursive: true });
  }
  git("-C", source, "add", "--force", ".");
  const tree = git("-C", source, "write-tree").toString().trim();
  const input = git("-C", source, "archive", "--format=tar", tree);
  mkdirSync(installed, { recursive: true });
  execFileSync("tar", ["-xf", "-"], { cwd: installed, input });
  for (const path of [".github", "AGENTS.md", "README.md", "evals", "rules/evaluation-taxonomy.json", "scripts/__tests__",
    "scripts/check-public-files.mjs", "scripts/evaluate-harness.mjs"]) {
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
  for (const path of ["plugin.json", ".agents/plugins/marketplace.json", "hooks/hooks.json",
    "scripts/project-plugin.mjs", "scripts/ensure-skills.mjs", "scripts/lib/project-skills.mjs",
    "scripts/snapshot-repository.mjs", "rules/external-skills.json"]) {
    assert.ok(existsSync(join(installed, path)), path);
  }
  delete env.BLACKTOKKI_WORKSPACE;
  const output = execFileSync(process.execPath, [join(installed, "scripts/worklog.mjs"), "path", "."],
    { cwd: project, env, encoding: "utf8" });
  assert.equal(JSON.parse(output).repository, "project");
  assert.equal(JSON.parse(output).path, join(installed, "docs/worklogs/project/main.md"));
  const result = execFileSync(process.execPath, [join(installed, "scripts/worklog.mjs"), "metadata", "."],
    { cwd: project, env, encoding: "utf8" });
  assert.equal(JSON.parse(result).files, 0);
  assert.equal(existsSync(join(project, ".agents/skills")), false);
  assert.deepEqual(readdirSync(join(installed, "skills")).sort(), names);
  assert.equal(existsSync(join(installed, "docs/worklogs")), false);
});
