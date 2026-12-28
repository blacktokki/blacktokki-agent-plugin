/**
 * Git 메타데이터로 원본과 작업 트리를 확인합니다.
 * @module repositories
 */

import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";

// Git 훅에서 상속한 저장소 선택 정보는 -C보다 우선한다. 인증과 전송 설정은 유지한다.
const repositoryVariables = [
  "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_IMPLICIT_WORK_TREE", "GIT_PREFIX", "GIT_NAMESPACE",
  "GIT_SHALLOW_FILE", "GIT_GRAFT_FILE", "GIT_REPLACE_REF_BASE", "GIT_QUARANTINE_PATH",
];

/**
 * @returns {NodeJS.ProcessEnv} 호출자의 작업 트리·인덱스·객체 경로를 상속하지 않는 Git 실행 환경
 */
export function gitEnvironment() {
  const env = { ...process.env, GIT_NO_REPLACE_OBJECTS: "1" };
  for (const key of repositoryVariables) delete env[key];
  return env;
}

/**
 * 캐시에서 실행해도 대상 작업 트리의 매니페스트로 플러그인 원본을 식별한다.
 * @param {string} root Git이 확인한 작업 트리 루트
 * @returns {boolean} 이 플러그인을 개발하는 저장소인지 여부
 * @throws {Error} 매니페스트 파일을 읽을 수 없는 경우
 */
export function isPluginSource(root) {
  const manifest = join(root, "plugin.json");
  if (!lstatSync(manifest, { throwIfNoEntry: false })?.isFile()) return false;
  const source = readFileSync(manifest, "utf8");
  try { return JSON.parse(source)?.name === "blacktokki-agent-plugin"; }
  catch { return false; }
}

/**
 * Git 공통 디렉터리가 같은 원본과 실제 작업 트리를 식별합니다. 폴더명으로 worktree를 추측하지 않습니다.
 * @param {string} input 저장소 또는 하위 경로
 * @returns {{name: string, root: string, originalRoot: string, commonDirectory: string}} 원본 이름과 실제 작업 경로
 * @throws {Error} Git 원본을 확인할 수 없을 때
 */
export function resolveRepositoryIdentity(input) {
  if (typeof input !== "string" || !input.trim()) throw new Error("repository가 필요합니다");
  const git = (directory, args) => execFileSync("git", ["-C", directory, ...args], {
    env: gitEnvironment(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 10_000,
  }).replace(/\n$/u, "");
  let root, originalRoot, commonDirectory;
  try {
    const directory = realpathSync(resolve(input));
    root = realpathSync(git(directory, ["rev-parse", "--show-toplevel"]));
    const subpath = relative(root, directory);
    if (isAbsolute(subpath) || subpath === ".." || subpath.startsWith(".." + sep)) {
      throw new Error("입력 경로가 확인한 작업 트리 밖에 있습니다");
    }
    commonDirectory = realpathSync(git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]));
    const original = git(root, ["worktree", "list", "--porcelain", "-z"]).split("\0").find((line) => line.startsWith("worktree "));
    if (!original) throw new Error("원본 작업 트리 없음");
    originalRoot = realpathSync(original.slice("worktree ".length));
    if (realpathSync(git(originalRoot, ["rev-parse", "--path-format=absolute", "--git-common-dir"])) !== commonDirectory) {
      throw new Error("원본 Git 경계 불일치");
    }
  } catch {
    throw new Error("Git 원본을 확인할 수 없습니다");
  }
  return { name: basename(originalRoot), root, originalRoot, commonDirectory };
}
