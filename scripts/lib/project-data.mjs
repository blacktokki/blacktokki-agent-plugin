/** 작업 트리별 스킬과 세션 작업공간의 로컬 기록 경계. 경로 조회와 세션 시작은 파일을 쓰지 않는다. */
import { spawnSync } from "node:child_process";
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, sep } from "node:path";
import pins from "../../rules/external-skills.json" with { type: "json" };
import { gitEnvironment } from "./repositories.mjs";

const dataPath = ".agents/plugins/blacktokki-agent-plugin/data";
export const worklogParts = [...dataPath.split("/"), "worklogs"];
export const metricFolder = "metric";
const dataFolders = [worklogParts.join("/"), dataPath + "/" + metricFolder];

// 아직 생성하지 않은 폴더도 가장 가까운 실제 상위 경로부터 조사한다.
// 중첩 저장소와 연결된 작업 트리의 .git 파일을 모두 경계로 취급한다.
function gitRootFor(folder) {
  let path = folder;
  let entry = lstatSync(path, { throwIfNoEntry: false });
  while (!entry && path !== dirname(path)) {
    path = dirname(path);
    entry = lstatSync(path, { throwIfNoEntry: false });
  }
  if (!entry?.isDirectory() || realpathSync(path) !== path) throw new Error("실제 디렉터리에서만 Git 제외 경로를 확인할 수 있습니다");
  for (;;) {
    if (lstatSync(join(path, ".git"), { throwIfNoEntry: false })) return path;
    if (dirname(path) === path) return undefined;
    path = dirname(path);
  }
}

/**
 * @param {string} root 세션에서 지정한 실제 작업공간 경로
 * @returns {boolean} 상위 Git 작업 트리에 속하지 않는 디렉터리인지 여부
 * @throws {Error} 경로를 검사할 수 없는 경우
 */
export function outsideGitTree(root) {
  if (!lstatSync(root).isDirectory()) throw new Error("작업공간에는 디렉터리를 지정하세요");
  return !gitRootFor(root);
}

/**
 * @param {string} session 세션 시작 폴더의 실제 경로
 * @param {{name: string, root: string, originalRoot: string}} identity Git이 확인한 원본과 작업 트리
 * @returns {string} 해당 원본의 스킬과 기록을 공유하는 작업공간
 * @throws {Error} 디렉터리 또는 Git 경계를 검사할 수 없는 경우
 */
export function projectWorkspace(session, { name, root, originalRoot }) {
  const parent = dirname(session);
  if (parent === dirname(parent) || parent === homedir() || dirname(root) !== parent ||
      dirname(originalRoot) !== parent || !outsideGitTree(session)) return session;
  // 형제 저장소의 공용 기록이 이미 있는 경우에만 한 단계 위를 사용한다. 링크는 따라가지 않는다.
  let path = parent;
  for (const part of [...worklogParts, name]) {
    path = join(path, part);
    if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) return session;
  }
  return realpathSync(path) === path ? parent : session;
}

const gitPath = (root, path) => relative(root, path).split(sep).join("/");

function protectedFolder(folder, files) {
  const root = gitRootFor(folder);
  if (!root) return true;
  // Git 루트 자체는 상위 저장소의 제외 규칙으로 보호할 수 없다.
  if (root === folder) return false;
  const git = (cwd, args, input) => spawnSync("git", ["-C", cwd, ...args], {
    env: gitEnvironment(), encoding: "utf8", timeout: 10000, input,
  });
  // 폴더가 제외돼도 ! 규칙으로 특정 파일을 다시 포함할 수 있다. 하나만 제외돼도 종료 코드는 0이다.
  const paths = [gitPath(root, folder) + "/", ...Array.from(files, (file) => gitPath(root, file))];
  const input = paths.join("\0") + "\0";
  const ignored = git(root, ["check-ignore", "-z", "--stdin"], input);
  if (![0, 1].includes(ignored.status)) throw new Error("기록과 지표의 Git 제외 여부를 확인할 수 없습니다");
  if (ignored.stdout !== input) return false;
  // 중첩 저장소를 만들기 전에 상위 저장소가 추적하던 파일도 인덱스에 남는다.
  for (let owner = root; owner; owner = gitRootFor(dirname(owner))) {
    const tracked = git(owner, ["--literal-pathspecs", "ls-files", "--cached", "-z", "--", gitPath(owner, folder)]);
    if (tracked.status !== 0) throw new Error("기록과 지표의 Git 추적 상태를 확인할 수 없습니다");
    if (tracked.stdout) return false;
    if (owner === dirname(owner)) break;
  }
  return true;
}

/**
 * @param {string} worklog 브랜치 기록의 Markdown 경로
 * @returns {string} 같은 브랜치의 통합 지표 파일명
 */
export function metricFilename(worklog) {
  return basename(worklog, ".md") + ".json";
}

/**
 * @param {string} workspace 세션 작업공간
 * @param {string[]} [recordDirectories] Git 원본과 대조한 저장소별 기록 폴더의 실제 경로
 * @param {string[]} [records] 새로 작성하거나 갱신할 Markdown의 실제 절대 경로. 대응하는 작업공간 JSON도 검사한다.
 * @returns {string[]} 폴더나 대상 파일이 Git에서 제외되지 않았거나 추적 중인 파일이 있는 폴더의 절대 경로
 * @throws {Error} 실제 경로나 Git 제외 상태를 확인할 수 없는 경우
 */
export function unprotectedDataPaths(workspace, recordDirectories = [], records = []) {
  const root = realpathSync(workspace);
  const folders = new Map(dataFolders.map((path) => [join(root, path), new Set()]));
  const directories = new Set(recordDirectories);
  for (const file of records) directories.add(dirname(file));
  for (const directory of directories) {
    // 링크한 원본에는 기록만 쓴다. 저장소별 기록 폴더 자체가 별도 작업 트리일 수도 있다.
    folders.set(dirname(directory), new Set());
    if (lstatSync(join(directory, ".git"), { throwIfNoEntry: false })) folders.set(directory, new Set());
  }
  const metrics = join(root, dataPath, metricFolder);
  for (const file of records) {
    folders.get(dirname(dirname(file))).add(file);
    folders.get(metrics).add(join(metrics, metricFilename(file)));
  }
  const missing = [];
  for (const [folder, files] of folders) {
    if (!protectedFolder(folder, files)) missing.push(folder);
  }
  return missing;
}

function ruleFor(root, folder) {
  const path = gitPath(root, folder);
  if (!path || /[\r\n]/u.test(path)) throw new Error("Git 제외 규칙에 추가할 수 없는 경로입니다");
  return "/" + path.replace(/[\\*?\[\]]/gu, "\\$&") + "/";
}

function addRules(root, rules) {
  const path = join(root, ".gitignore");
  for (let attempt = 0; attempt < 3; attempt++) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1 || realpathSync(path) !== path)) {
      throw new Error(".gitignore는 작업 트리의 일반 파일이어야 합니다");
    }
    const before = stat ? readFileSync(path) : Buffer.alloc(0);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(before);
    if (text.includes("\0")) throw new Error(".gitignore의 인코딩을 확인하세요");
    const lines = new Set(text.split(/\r?\n/u));
    const missing = rules.filter((rule) => {
      const forms = [rule, rule.slice(1)];
      if (rule.endsWith("/")) forms.push(rule.slice(0, -1), rule.slice(1, -1));
      return !forms.some((form) => lines.has(form));
    });
    if (!missing.length) return;
    const newline = text.includes("\r\n") ? "\r\n" : "\n";
    const suffix = (text && !text.endsWith("\n") ? newline : "") + missing.join(newline) + newline;
    let fd;
    try {
      fd = openSync(path, stat ? "a" : "wx");
      const now = fstatSync(fd);
      if (!now.isFile() || now.nlink !== 1 || realpathSync(path) !== path ||
          (stat && (stat.dev !== now.dev || stat.ino !== now.ino)) || !readFileSync(path).equals(before)) continue;
      writeFileSync(fd, suffix);
      return;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }
  throw new Error("준비 중 .gitignore가 변경되었습니다. 다시 시도하세요");
}

/**
 * @param {string} root 스킬 설치 루트
 * @returns {string|undefined} 스킬을 관리하는 Git 작업 트리의 루트. Git 관리 밖이면 undefined
 * @throws {Error} 이름이나 제외 파일이 안전하지 않거나 쓰기에 실패한 경우
 */
export function ensureSkillIgnores(root) {
  const skills = join(root, ".agents", "skills");
  const owner = gitRootFor(skills);
  const directory = owner ?? root;
  const rules = Object.keys(pins).map((name) => {
    if (!/^[a-z0-9-]+$/u.test(name)) throw new Error("외부 스킬 이름이 잘못됐습니다");
    return ruleFor(directory, join(skills, name));
  });
  const prefix = directory === skills ? "/" : ruleFor(directory, skills);
  addRules(directory, [...rules, prefix + ".install-*/"]);
  return owner;
}

/**
 * @param {{root:string, originalRoot:string, workspace?:string}} identity 설치 루트, Git 원본 및 세션 작업공간
 * @returns {void}
 * @throws {Error} 제외 규칙을 쓸 수 없거나 현재 작업공간의 데이터 폴더가 보호되지 않은 경우
 */
export function ensureDataIgnores({ root, originalRoot, workspace = root }) {
  // 다른 저장소의 세션에서 준비하더라도 설치 대상과 그 원본 밖의 파일은 수정하지 않는다.
  const roots = new Set([root, originalRoot]);
  const active = roots.has(workspace) || roots.has(gitRootFor(workspace));
  // 연결된 작업 트리의 기본 규칙은 유지하되 사용하지 않는 경로의 인덱스는 검사하지 않는다.
  for (const directory of roots) {
    if (directory !== workspace) addRules(directory, dataFolders.map((path) => "/" + path + "/"));
  }
  if (!active) return;
  for (const path of dataFolders) {
    const folder = join(workspace, path);
    const owner = gitRootFor(folder) ?? workspace;
    if (owner !== folder) addRules(owner, [ruleFor(owner, folder)]);
  }
  const missing = unprotectedDataPaths(workspace);
  if (missing.length) throw new Error("기록과 지표의 Git 제외 규칙 및 추적 상태를 확인하세요. " + missing.join(", "));
}
