/**
 * Git에 포함할 파일의 경로·본문을 검사한다. 결과에는 발견 위치와 종류만 남긴다.
 * @module check-public-files
 */
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classifySensitiveKinds } from "./lib/redaction.mjs";
import { gitEnvironment } from "./lib/repositories.mjs";

const root = resolve(import.meta.dirname, "..");
const pathsDecoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// 작업 파일이 삭제되거나 다시 편집돼도 다음 커밋의 내용은 인덱스가 가리키는 객체다.
function indexFiles(git) {
  const files = new Map();
  const entries = pathsDecoder.decode(git(["ls-files", "--stage", "-z"])).split("\0");
  for (const entry of entries) {
    if (!entry) continue;
    const tab = entry.indexOf("\t");
    const [mode, oid, stage] = entry.slice(0, tab).split(" ");
    if (stage !== "0") throw new Error("Git 인덱스의 충돌을 먼저 해결하세요");
    if (mode === "160000") continue; // 하위 저장소의 커밋에는 이 저장소의 파일 본문이 없다.
    files.set(entry.slice(tab + 1), oid);
  }
  return files;
}

// 본문 안에 줄바꿈이나 NUL이 있을 수 있으므로 Git이 반환한 바이트 수로 구분한다.
function readBlobs(git, files) {
  const blobs = new Map();
  const ids = [...new Set(files.values())];
  if (!ids.length) return blobs;
  const data = git(["cat-file", "--batch"], ids.join("\n") + "\n");
  let cursor = 0;
  for (const id of ids) {
    const end = data.indexOf(10, cursor);
    const [oid, type, size] = data.toString("ascii", cursor, end).split(" ");
    const next = end + 1 + Number(size);
    if (end < 0 || oid !== id || type !== "blob" || !/^\d+$/u.test(size) || data[next] !== 10) {
      throw new Error("인덱스의 파일 내용을 확인할 수 없습니다");
    }
    blobs.set(id, data.toString("utf8", end + 1, next));
    cursor = next + 1;
  }
  return blobs;
}

function workingContent(directory, path) {
  // 인덱스에 남은 하위 경로의 상위 폴더가 링크로 교체됐을 수 있다.
  let file = directory;
  for (const part of path.split("/")) {
    if (!lstatSync(file, { throwIfNoEntry: false })?.isDirectory()) return undefined;
    file = join(file, part);
  }
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat || stat.isDirectory()) return undefined;
  if (stat.isSymbolicLink()) return readlinkSync(file);
  if (stat.isFile()) return readFileSync(file, "utf8");
  throw new Error("일반 파일과 링크만 검사할 수 있습니다");
}

/**
 * @param {string} directory 검사할 Git 루트
 * @param {(path: string, content: string, source: string) => void} visit 경로별로 서로 다른 인덱스·작업 트리 본문과 링크 대상 문자열을 검사하는 함수
 * @returns {number} 검사한 고유 경로 수
 * @throws {Error} Git 목록·객체·파일을 읽지 못하거나 병합 충돌이 남아 있는 경우
 */
export function visitPublicFiles(directory, visit) {
  directory = realpathSync(directory);
  const env = gitEnvironment();
  const git = (args, input) => execFileSync("git", ["-C", directory, ...args], {
    env, input, stdio: "pipe", maxBuffer: 32 * 1024 * 1024,
  });
  const index = indexFiles(git);
  const blobs = readBlobs(git, index);
  const others = pathsDecoder.decode(git(["ls-files", "--others", "--exclude-standard", "-z"])).split("\0").filter(Boolean);
  const paths = new Set([...index.keys(), ...others]);
  for (const path of paths) {
    const staged = blobs.get(index.get(path));
    const working = workingContent(directory, path);
    if (staged !== undefined) visit(path, staged, working === staged ? "인덱스 및 작업 트리" : "인덱스");
    if (working !== undefined && working !== staged) visit(path, working, "작업 트리");
    if (working === undefined && staged === undefined) throw new Error("검사 중 파일이 변경되었습니다");
  }
  return paths.size;
}

function kinds(text) {
  const found = classifySensitiveKinds(text).blockingKinds;
  if (/\b(?:gh[pousr]_\w{20,}|github_pat_[\w]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16}|sk-[\w-]{20,}|xox[baprs]-[\w-]{10,}|npm_\w{20,}|glpat-[\w-]{16,}|AIza[\w-]{35})/u.test(text)) found.push("TOKEN");
  if (/\b(?:https?|postgres(?:ql)?|mysql|redis|mongodb(?:\+srv)?):\/\/[^/\s:@]+:[^/\s@]+@/iu.test(text)) found.push("URL_CREDENTIALS");
  if (/(?:\/Users\/|\/home\/|[a-z]:\\Users\\)[a-z0-9_.-]+/iu.test(text)) found.push("HOME_PATH");
  return found;
}

/**
 * @param {string} directory 검사할 Git 루트
 * @returns {{count: number, findings: string[]}} 검사 수와 원문을 제외한 진단 목록
 * @throws {Error} 파일 목록·내용을 읽지 못한 경우
 */
export function checkPublicFiles(directory) {
  const findings = [];
  const count = visitPublicFiles(directory, (path, content, location) => {
    const pathKinds = kinds(path);
    if (/(?:^|\/)(?:\.env(?:\..+)?|id_rsa|id_ed25519|[^/]+\.(?:p12|pfx|key))$/iu.test(path)) pathKinds.push("PRIVATE_FILE");
    if (pathKinds.length) findings.push(location + " 파일 경로 — " + pathKinds.join(", "));
    // Git 테스트에 쓰는 예약 도메인 주소만 허용한다. 같은 줄의 다른 값도 검사한다.
    const source = path.startsWith("scripts/__tests__/")
      ? content.replace(/\b(?:admin@example\.com|(?:tests?|fixture)@example\.invalid)\b(?![.-])/gu, "")
      : content;
    const bodyKinds = kinds(source);
    if (bodyKinds.length) findings.push(location + " " + (pathKinds.length ? "파일 본문" : JSON.stringify(path)) + " — " + bodyKinds.join(", "));
  });
  return { count, findings };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { count, findings } = checkPublicFiles(root);
    console.log("공개 파일 검사 " + count + "개");
    if (findings.length) {
      console.error(findings.join("\n"));
      process.exitCode = 1;
    }
  } catch {
    console.error("공개 파일 검사를 완료하지 못했습니다. Git 작업 트리와 읽기 권한을 확인하세요.");
    process.exitCode = 1;
  }
}
