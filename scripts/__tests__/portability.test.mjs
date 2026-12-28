import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { checkPublicFiles, visitPublicFiles } from "../check-public-files.mjs";

const root = resolve(import.meta.dirname, "../..");
const localTerms = resolve(root, "../.blacktokki-agent-plugin/private-terms.txt");

// Windows에서 core.symlinks=false인 checkout은 Git 링크를 대상 문자열 파일로 보관한다.
function checkoutLink(dir, target) {
  const path = join(dir, "link");
  if (process.platform === "win32") writeFileSync(path, target);
  else symlinkSync(target, path);
}

function normalize(value) {
  return value.normalize("NFKC").toLowerCase().replace(/(?<=[a-z0-9])[ ._-]+(?=[a-z0-9])/gu, "");
}

function scan(directory, terms) {
  const patterns = terms.map(normalize).filter(Boolean);
  const matches = (value) => {
    const text = normalize(value);
    return patterns.some((pattern) => text.includes(pattern));
  };
  const findings = [];
  const count = visitPublicFiles(directory, (path, content) => {
    if (matches(path)) findings.push("파일 경로에 사용처 식별자 포함");
    else if (matches(content)) findings.push(path);
  });
  return { count, findings };
}

test("Git이 무시하는 파일을 제외하고 경로와 본문의 사용처 식별자를 검사한다", (t) => {
  const local = lstatSync(localTerms, { throwIfNoEntry: false });
  const terms = [process.env.PLUGIN_PRIVATE_TERMS, local?.isFile() ? readFileSync(localTerms, "utf8") : ""]
    .filter(Boolean).join("\n").split(/\r?\n/u).map((term) => term.trim()).filter(Boolean);
  if (!terms.length) return t.skip("이 환경에 외부 검사어가 지정되지 않았습니다");
  const { count, findings } = scan(root, terms);
  t.diagnostic("검사 대상 파일 수 " + count);
  assert.deepEqual(findings, [], "실제 사용처의 식별자를 가상 예시로 교체하세요. " + findings.join(", "));
});

test("식별자 검사는 숨김 파일·새 파일·유니코드 표기를 확인하고 무시된 파일은 건너뛴다", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "plugin-scan-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", directory]);
  writeFileSync(join(directory, ".gitignore"), "/private.txt\n");
  writeFileSync(join(directory, "private.txt"), "SampleApp");
  writeFileSync(join(directory, ".example"), "sample_APP");
  writeFileSync(join(directory, "ordinary.md"), "가상 용어");
  writeFileSync(join(directory, "sample-app.txt"), "");
  writeFileSync(join(directory, "example.md"), "가상용어".normalize("NFD"));
  const { findings } = scan(directory, ["SampleApp", "가상용어"]);
  assert.deepEqual(findings.sort(), [".example", "example.md", "파일 경로에 사용처 식별자 포함"].sort());
});

test("작업 파일에서 지우거나 수정한 스테이징 본문과 링크 대상도 검사하고 경로는 한 번씩 센다", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "plugin-index-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-C", dir, ...args]);
  git("init", "-q");
  const token = "ghp_" + "a".repeat(36);
  const email = ["sensitive", "example.invalid"].join("@");
  writeFileSync(join(dir, "cleaned.txt"), token + " SampleApp");
  writeFileSync(join(dir, "deleted.txt"), email);
  writeFileSync(join(dir, "same.txt"), "same");
  writeFileSync(join(dir, "changed.txt"), "safe");
  checkoutLink(dir, "SampleApp/" + email);
  git("add", ".");
  if (process.platform === "win32") git("update-index", "--cacheinfo", "120000," + git("rev-parse", ":link").toString().trim() + ",link");
  writeFileSync(join(dir, "cleaned.txt"), "safe");
  rmSync(join(dir, "deleted.txt"));
  rmSync(join(dir, "link"));
  checkoutLink(dir, "safe");
  writeFileSync(join(dir, "changed.txt"), token);
  const { count, findings } = checkPublicFiles(dir);
  assert.equal(count, 5);
  assert.equal(findings.length, 4);
  assert.ok(findings.some((line) => line.startsWith("인덱스 ") && line.includes("cleaned.txt")));
  assert.ok(findings.some((line) => line.startsWith("작업 트리 ") && line.includes("changed.txt")));
  for (const [name, kind] of [["cleaned.txt", "TOKEN"], ["deleted.txt", "EMAIL"], ["link", "EMAIL"], ["changed.txt", "TOKEN"]]) {
    assert.ok(findings.some((line) => line.includes(name) && line.includes(kind)), name);
  }
  assert.ok(!findings.join().includes(token) && !findings.join().includes(email));
  assert.deepEqual(scan(dir, ["sampleapp"]).findings.sort(), ["cleaned.txt", "link"]);
  const visited = [];
  visitPublicFiles(dir, (path, content) => { if (path === "same.txt") visited.push(content); });
  assert.deepEqual(visited, ["same"]);
});

test("공개 검사는 호출자의 Git 인덱스가 아닌 검사 대상의 인덱스를 읽는다", (t) => {
  const base = mkdtempSync(join(tmpdir(), "plugin-foreign-index-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const repo = join(base, "target"), caller = join(base, "caller");
  for (const dir of [repo, caller]) execFileSync("git", ["init", "-q", dir]);
  const path = join(repo, process.platform === "win32" ? "line break.txt" : "line\nbreak.txt");
  writeFileSync(path, "before\0\n" + "ghp_" + "a".repeat(36));
  execFileSync("git", ["-C", repo, "add", "."]);
  writeFileSync(path, "clean");
  const source = 'import {checkPublicFiles} from "./scripts/check-public-files.mjs";' +
    'console.log(JSON.stringify(checkPublicFiles(process.argv[1])))';
  const env = { ...process.env, GIT_DIR: join(caller, ".git"), GIT_WORK_TREE: caller,
    GIT_INDEX_FILE: join(caller, ".git", "index"), GIT_OBJECT_DIRECTORY: join(caller, ".git", "objects") };
  const result = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", source, repo],
    { cwd: root, env, encoding: "utf8" }));
  assert.equal(result.count, 1);
  assert.equal(result.findings.length, 1);
  assert.match(result.findings[0], /인덱스 .*TOKEN/u);
});

test("스테이징한 디렉터리가 링크로 교체되어도 외부 파일을 읽지 않고 인덱스를 검사한다", (t) => {
  const base = mkdtempSync(join(tmpdir(), "plugin-index-dir-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const dir = join(base, "app"), nested = join(dir, "nested");
  execFileSync("git", ["init", "-q", dir]);
  mkdirSync(nested);
  writeFileSync(join(nested, "file.txt"), "staged");
  execFileSync("git", ["-C", dir, "add", "."]);
  rmSync(nested, { recursive: true });
  const outside = join(base, "outside");
  mkdirSync(outside);
  writeFileSync(join(outside, "file.txt"), "outside");
  symlinkSync(outside, nested, "junction");
  const values = [];
  visitPublicFiles(dir, (path, content) => { if (path === "nested/file.txt") values.push(content); });
  assert.deepEqual(values, ["staged"]);
});

test("공개 검사는 별도 검사어 없이 숨김 파일·토큰·키·링크를 확인하고 값과 민감한 경로는 출력하지 않는다", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "plugin-public-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", dir]);
  const token = "ghp_" + "a".repeat(36);
  const email = ["sensitive", "example.invalid"].join("@");
  const write = (file, value) => writeFileSync(join(dir, file), value);
  write(".gitignore", "/ignored\n");
  write("ignored", token);
  write("safe.md", "https://example.org/docs");
  assert.deepEqual(checkPublicFiles(dir), { count: 2, findings: [] });
  write(".hidden", token);
  write(email, email);
  write(".env", "local");
  write("secret.txt", ["api_key", "private-value"].join("="));
  write("config.json", JSON.stringify({ ["password"]: "private-value" }));
  write("key.txt", ["-----BEGIN", "PRIVATE KEY-----"].join(" "));
  write("db", "postgresql://" + "test:private-value" + "@example.invalid/db");
  checkoutLink(dir, "ignored");
  const { count, findings } = checkPublicFiles(dir);
  assert.equal(count, 10);
  const output = findings.join("\n");
  for (const kind of ["TOKEN", "EMAIL", "PRIVATE_FILE", "PRIVATE_KEY", "URL_CREDENTIALS"]) assert.ok(output.includes(kind));
  assert.equal(output.match(/CREDENTIAL_ASSIGNMENT/gu)?.length, 2);
  for (const value of [email, token, "private-value", "ignored", "link"]) assert.ok(!output.includes(value));
});
