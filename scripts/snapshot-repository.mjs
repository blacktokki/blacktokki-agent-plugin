/**
 * Git 저장소의 일관된 상태 스냅샷을 만들고 구현 전후 변경 범위를 검증합니다.
 * @module snapshot-repository
 */

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile, readlink } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { gitEnvironment, resolveRepositoryIdentity } from "./lib/repositories.mjs";

const execFileAsync = promisify(execFile);

/**
 * @typedef {object} RepositorySnapshot
 * @property {string} repository
 * @property {string} repositoryName
 * @property {string} originalRepository
 * @property {string} branch
 * @property {boolean} detached
 * @property {string} head
 * @property {string[]} status
 * @property {string[]} changedFiles
 * @property {string[]} unstagedFiles
 * @property {string[]} stagedFiles
 * @property {string[]} untrackedFiles
 * @property {Record<string, string>} fileDigests
 * @property {string} stagedDigest
 */

/**
 * 저장소에서 Git 명령을 실행합니다.
 * @param {string} repository 저장소 경로
 * @param {string[]} args Git 인수
 * @returns {Promise<string>} 표준 출력
 */
async function git(repository, args) {
  const result = await execFileAsync("git", ["-C", repository, ...args], {
    env: gitEnvironment(),
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout: 120_000,
  });
  return result.stdout;
}

/**
 * NUL 구분 Git 출력을 경로 배열로 바꿉니다.
 * @param {string} value Git 출력
 * @returns {string[]} 경로 배열
 */
function nulPaths(value) {
  return value.split("\0").filter(Boolean);
}

/**
 * 문자열의 SHA-256 해시를 계산합니다.
 * @param {string|Buffer} value 해시할 값
 * @returns {string} 16진수 해시
 */
function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

/**
 * 작업 트리 경로의 현재 내용 지문을 계산합니다.
 * @param {string} repository 저장소 루트
 * @param {string} path 저장소 상대 경로
 * @returns {Promise<string>} 내용 지문 또는 삭제 표식
 */
async function fileDigest(repository, path) {
  const absolutePath = resolve(repository, path);
  try {
    const metadata = await lstat(absolutePath);
    if (metadata.isSymbolicLink()) return `symlink:${digest(await readlink(absolutePath))}`;
    if (!metadata.isFile()) return `non-file:${metadata.mode}`;
    return digest(await readFile(absolutePath));
  } catch (error) {
    if (error && typeof error === "object" && error.code === "ENOENT") return "absent";
    throw error;
  }
}

/**
 * 변경 파일별 지문을 계산합니다.
 * @param {string} repository 저장소 루트
 * @param {string[]} paths 저장소 상대 경로
 * @returns {Promise<Record<string, string>>} 경로별 지문
 */
async function fileDigests(repository, paths) {
  const entries = await Promise.all(paths.map(async (path) => [path, await fileDigest(repository, path)]));
  return Object.fromEntries(entries);
}

/**
 * 한 번의 내부 일관성 검사를 포함해 Git과 작업 트리 상태를 읽습니다.
 * @param {string} repository 저장소 루트
 * @returns {Promise<Omit<RepositorySnapshot, "repository">>} 저장소 상태
 */
async function captureRepositoryState(repository) {
  const headBefore = (await git(repository, ["rev-parse", "HEAD"])).trim();
  const branchBefore = (await git(repository, ["branch", "--show-current"])).trim();
  const statusBefore = await git(repository, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  const unstagedFiles = nulPaths(await git(repository, ["diff", "--name-only", "-z"]));
  const stagedFiles = nulPaths(await git(repository, ["diff", "--cached", "--name-only", "-z"]));
  const untrackedFiles = nulPaths(await git(repository, ["ls-files", "--others", "--exclude-standard", "-z"]));
  const changedFiles = [...new Set([...unstagedFiles, ...stagedFiles, ...untrackedFiles])].sort();
  const currentFileDigests = await fileDigests(repository, changedFiles);
  const stagedDigest = digest(await git(repository, ["diff", "--cached", "--binary", "--no-ext-diff"]));
  const statusAfter = await git(repository, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  const branchAfter = (await git(repository, ["branch", "--show-current"])).trim();
  const headAfter = (await git(repository, ["rev-parse", "HEAD"])).trim();
  if (headBefore !== headAfter || branchBefore !== branchAfter || statusBefore !== statusAfter) {
    throw new Error("스냅샷을 읽는 동안 저장소 상태가 변경되었습니다. 다시 시도하십시오");
  }
  return {
    branch: branchAfter,
    detached: branchAfter.length === 0,
    head: headAfter,
    status: statusAfter.split("\0").filter(Boolean),
    changedFiles,
    unstagedFiles,
    stagedFiles,
    untrackedFiles,
    fileDigests: currentFileDigests,
    stagedDigest,
  };
}

/**
 * 읽는 동안 HEAD나 상태가 바뀌지 않은 일관된 저장소 스냅샷을 만듭니다.
 * @param {string} input 저장소 또는 그 하위 경로
 * @returns {Promise<RepositorySnapshot>} 저장소 스냅샷
 * @throws {Error} Git 원본을 확인할 수 없거나 읽는 동안 상태가 바뀐 경우
 */
export async function snapshotRepository(input) {
  const identity = resolveRepositoryIdentity(input);
  const repository = identity.root;
  const first = await captureRepositoryState(repository);
  const second = await captureRepositoryState(repository);
  if (JSON.stringify(first) !== JSON.stringify(second)) {
    throw new Error("스냅샷을 읽는 동안 저장소 상태가 변경되었습니다. 다시 시도하십시오");
  }
  return { repository, repositoryName: identity.name, originalRepository: identity.originalRoot, ...second };
}

/**
 * 두 스냅샷을 비교해 커밋·스테이징·허용 범위 위반을 찾습니다.
 * @param {RepositorySnapshot} before 구현 전 스냅샷
 * @param {RepositorySnapshot} after 구현 후 스냅샷
 * @param {string[]} expectedFiles 수정을 허용한 파일의 저장소 상대 경로
 * @returns {{status: "OK"|"FAILED", changedFiles: string[], unexpectedFiles: string[], violations: string[]}}
 */
export function compareRepositorySnapshots(before, after, expectedFiles) {
  if (!before || !after || !Array.isArray(expectedFiles)) throw new Error("비교할 스냅샷과 expectedFiles 배열이 필요합니다");
  if (!expectedFiles.length || !expectedFiles.every((path) => typeof path === "string" && path.trim() && !isAbsolute(path) && !path.split(/[\\/]/u).includes(".."))) {
    throw new Error("expectedFiles는 안전한 저장소 상대 경로 배열이어야 합니다");
  }
  if (typeof before.stagedDigest !== "string" || typeof after.stagedDigest !== "string") throw new Error("현재 형식의 저장소 스냅샷이 필요합니다");
  if (before.repository !== after.repository) throw new Error("서로 다른 저장소의 스냅샷은 비교할 수 없습니다");
  const violations = [];
  if (before.branch !== after.branch) violations.push("구현 중 브랜치가 변경되었습니다");
  if (before.head !== after.head) violations.push("구현 중 커밋이 생성되거나 HEAD가 변경되었습니다");
  if (before.stagedDigest !== after.stagedDigest) violations.push("구현 중 스테이징 영역이 변경되었습니다");

  const allPaths = new Set([...Object.keys(before.fileDigests ?? {}), ...Object.keys(after.fileDigests ?? {})]);
  const changedFiles = [...allPaths]
    .filter((path) => before.fileDigests?.[path] !== after.fileDigests?.[path])
    .sort();
  const allowed = new Set(expectedFiles);
  const unexpectedFiles = changedFiles.filter((path) => !allowed.has(path));
  if (unexpectedFiles.length) violations.push(`expectedFiles 밖의 파일이 변경되었습니다: ${unexpectedFiles.join(", ")}`);
  if (!changedFiles.length) violations.push("구현 전후의 파일 내용 변경이 없습니다");

  return {
    status: violations.length ? "FAILED" : "OK",
    changedFiles,
    unexpectedFiles,
    violations,
  };
}

/**
 * JSON 파일을 읽습니다.
 * @param {string} path JSON 파일 경로
 * @returns {Promise<unknown>} 파싱한 값
 */
async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

/**
 * 스냅샷 생성 또는 비교 CLI를 실행합니다.
 * @param {string[]} args 명령행 인수
 * @returns {Promise<number>} 종료 코드
 */
async function main(args) {
  if (args[0] === "--compare") {
    if (args.length !== 4) throw new Error("사용법: node scripts/snapshot-repository.mjs --compare BEFORE_JSON AFTER_JSON EXPECTED_FILES_JSON");
    const result = compareRepositorySnapshots(await readJson(args[1]), await readJson(args[2]), await readJson(args[3]));
    console.log(JSON.stringify(result, null, 2));
    return result.status === "OK" ? 0 : 2;
  }
  if (args.length !== 1) throw new Error("사용법: node scripts/snapshot-repository.mjs REPOSITORY");
  console.log(JSON.stringify(await snapshotRepository(args[0]), null, 2));
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}
