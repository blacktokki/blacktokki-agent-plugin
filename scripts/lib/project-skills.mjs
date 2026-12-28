/**
 * npx skills add로 현재 작업 트리 또는 공용 작업공간에 없는 스킬만 고정 커밋에서 설치한다.
 * 프로젝트의 잠금 파일, 사용자 홈과 기존 스킬은 수정하지 않는다.
 * @module project-skills
 */
import { execFile, execFileSync } from "node:child_process";
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { gitEnvironment, resolveRepositoryIdentity } from "./repositories.mjs";
import { ensureLocalIgnores, isWorkspaceInstall, pluginPath } from "./project-data.mjs";

const run = promisify(execFile);
const plugin = resolve(import.meta.dirname, "../..");
const pins = JSON.parse(readFileSync(join(plugin, "rules/external-skills.json"), "utf8"));
export const externalSkillNames = Object.freeze(Object.keys(pins));
const stat = (path) => lstatSync(path, { throwIfNoEntry: false });

function checkDirectory(path, create) {
  if (create && !stat(path)) mkdirSync(path, { recursive: true });
  const entry = stat(path);
  if (entry && (!entry.isDirectory() || realpathSync(path) !== path)) {
    throw new Error("설치 경로에는 실제 디렉터리만 사용할 수 있습니다");
  }
}

function installationBase(repository) {
  const target = realpathSync(resolve(repository));
  const installedRoot = resolve(plugin, "../../..");
  const workspace = process.env.BLACKTOKKI_WORKSPACE
    ? realpathSync(resolve(process.env.BLACKTOKKI_WORKSPACE))
    : plugin === join(installedRoot, pluginPath) ? installedRoot : realpathSync(process.cwd());
  const child = relative(workspace, target);
  if (!isAbsolute(child) && child !== ".." && !child.startsWith(".." + sep) && isWorkspaceInstall(workspace)) {
    const file = join(workspace, ".agents/plugins/marketplace.json");
    if (stat(file)?.isFile() && realpathSync(file) === file) {
      const catalog = JSON.parse(readFileSync(file, "utf8"));
      const registered = catalog.plugins?.some((entry) => entry.name === "blacktokki-agent-plugin"
        && entry.source?.source === "local" && entry.source.path === "./" + pluginPath);
      if (registered) return { root: workspace, originalRoot: workspace, parts: [".agents", "skills"], shared: true };
    }
  }
  const { root, originalRoot } = resolveRepositoryIdentity(target);
  return { root, originalRoot, parts: [".agents", "skills"] };
}

function location({ root, parts }, name, create = false) {
  let current = root;
  for (const part of parts) {
    current = join(current, part);
    checkDirectory(current, create);
  }
  const directory = join(current, name);
  checkDirectory(directory, false);
  return directory;
}

function validateSkill(directory, name) {
  const path = join(directory, "SKILL.md");
  if (stat(path)?.isFile()) {
    const header = readFileSync(path, "utf8").match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u);
    if (header?.[1].split(/\r?\n/u).some((line) =>
      line.startsWith("name:") && [name, '"' + name + '"', "'" + name + "'"].includes(line.slice(5).trim()))) return path;
  }
  throw new Error(name + "의 SKILL.md를 확인할 수 없어 기존 디렉터리를 보존했습니다");
}

// npx가 만드는 잠금 파일과 에이전트별 설정을 프로젝트 밖에 격리한다.
async function download(scratch, name, pin) {
  const subpath = pin.directory === "." ? "" : pin.directory + "/";
  const url = "https://github.com/" + pin.source + "/tree/" + pin.commit + (subpath ? "/" + pin.directory : "");
  const args = ["--yes", "--ignore-scripts", "skills@1.12.2", "add", url, "--skill", name,
    "--agent", "universal", "--project", "--copy", "--yes", "--json"];
  const env = { ...gitEnvironment(), GIT_TERMINAL_PROMPT: "0", DISABLE_TELEMETRY: "1", DO_NOT_TRACK: "1",
    HOME: scratch, USERPROFILE: scratch, XDG_CONFIG_HOME: join(scratch, ".config") };
  // Windows에서도 스크립트의 바이트와 줄바꿈을 고정 커밋 그대로 유지한다.
  const count = Number(env.GIT_CONFIG_COUNT || 0);
  env["GIT_CONFIG_KEY_" + count] = "core.autocrlf";
  env["GIT_CONFIG_VALUE_" + count] = "false";
  env.GIT_CONFIG_COUNT = String(count + 1);
  try {
    // Windows의 npx.cmd에는 검증한 원본, 경로, 해시, 이름과 고정 옵션만 넘긴다.
    const options = { cwd: scratch, env, timeout: 120000, windowsHide: true };
    if (process.platform === "win32") await run("cmd.exe", ["/d", "/c", "npx.cmd", ...args], options);
    else await run("npx", args, options);
  } catch {
    throw new Error(name + "의 npx skills add 실행에 실패했습니다. npx와 npm, GitHub 연결을 확인하세요");
  }
  const lock = join(scratch, "skills-lock.json");
  if (!stat(lock)?.isFile()) throw new Error("npx skills 설치 기록을 확인할 수 없습니다");
  const entry = JSON.parse(readFileSync(lock, "utf8")).skills?.[name];
  if (entry?.source !== pin.source || entry.sourceType !== "github" || entry.commit !== pin.commit ||
      entry.skillPath !== subpath + "SKILL.md" || entry.installMode !== "copy") {
    throw new Error("npx skills 설치 원본, 커밋 또는 경로가 지정한 값과 다릅니다");
  }
  return location({ root: scratch, parts: [".agents", "skills"] }, name);
}

async function materialize(source, stage, name, pin) {
  cpSync(source, stage, {
    recursive: true, force: false,
    filter(path) {
      const entry = lstatSync(path);
      if ((!entry.isDirectory() && !entry.isFile()) || realpathSync(path) !== path || basename(path).toLowerCase() === ".git") {
        throw new Error(name + "에 설치할 수 없는 파일이 있습니다");
      }
      return true;
    },
  });
  // 하위 스킬을 설치할 때 저장소 루트의 라이선스는 복사되지 않는다.
  if (pin.includeLicense && !stat(join(stage, "LICENSE"))) {
    const url = "https://raw.githubusercontent.com/" + pin.source + "/" + pin.commit + "/LICENSE";
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error(name + "의 원본 라이선스를 가져오지 못했습니다");
    writeFileSync(join(stage, "LICENSE"), Buffer.from(await response.arrayBuffer()), { flag: "wx" });
  }
  if (pin.implicit === false) {
    mkdirSync(join(stage, "agents"), { recursive: true });
    writeFileSync(join(stage, "agents/openai.yaml"), "policy:\n  allow_implicit_invocation: false\n", { flag: "wx" });
  }
  validateSkill(stage, name);
}

async function install(base, name) {
  const pin = pins[name];
  if (!Object.hasOwn(pins, name) || !/^[a-z0-9-]+$/u.test(name)
      || !/^[\w.-]+\/[\w.-]+$/u.test(pin.source) || !/^[a-f0-9]{40}$/u.test(pin.commit)
      || !/^(?:\.|[\w-]+(?:\/[\w-]+)*)$/u.test(pin.directory)) {
    throw new Error("외부 스킬의 이름 또는 고정 설치 정보가 잘못됐습니다");
  }
  const target = location(base, name);
  // 하위 .gitignore에서 명시적으로 제외를 해제했다면 내려받기 전에 충돌을 알린다.
  if (!base.shared) {
    try {
      execFileSync("git", ["-C", base.root, "check-ignore", "--quiet", "--no-index", "--", ".agents/skills/" + name + "/SKILL.md"],
        { env: gitEnvironment(), timeout: 10000, stdio: "ignore" });
    } catch {
      throw new Error("외부 스킬의 Git 제외 규칙을 확인하세요. " + name);
    }
  }
  if (stat(target)) return { name, path: validateSkill(target, name), installed: false };
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), "agent-skill-")));
  let stage;
  try {
    const source = await download(scratch, name, pin);
    location(base, name, true);
    stage = mkdtempSync(join(dirname(target), ".install-" + name + "-"));
    await materialize(source, stage, name, pin);
    location(base, name);
    try {
      if (!stat(target)) {
        renameSync(stage, target);
        stage = undefined;
      }
    } catch (error) {
      // Windows에서 다른 설치기가 먼저 게시한 디렉터리로 rename하면 EPERM이 날 수 있다.
      // 실제 디렉터리가 생긴 경우에만 아래에서 이름과 SKILL.md를 다시 검증한다.
      const raced = process.platform === "win32" && error.code === "EPERM" && stat(target)?.isDirectory();
      if (!raced && !["EEXIST", "ENOTEMPTY"].includes(error.code)) throw error;
    }
    return { name, path: validateSkill(location(base, name), name), installed: !stage };
  } finally {
    if (stage) rmSync(stage, { recursive: true, force: true });
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * @param {string} repository 세션을 시작한 작업 트리 또는 하위 경로
 * @returns {string[]} 파일을 쓰거나 다운로드하지 않고 확인한 준비 대상
 * @throws {Error} Git 작업 트리 또는 등록한 작업공간을 확인할 수 없는 경우
 */
export function pendingProjectSkills(repository) {
  const base = installationBase(repository);
  return externalSkillNames.filter((name) => {
    try { validateSkill(location(base, name), name); return false; }
    catch { return true; }
  });
}

/**
 * @param {string} repository 대상 Git 작업 트리 또는 등록한 작업공간의 경로
 * @returns {Promise<{skills: object[], errors: string[]}>} 스킬별 경로와 실패 사유
 * @throws {Error} 작업 트리나 등록한 작업공간을 확인할 수 없을 때
 */
export async function ensureProjectSkills(repository) {
  const base = installationBase(repository);
  ensureLocalIgnores(base);
  const results = await Promise.allSettled(externalSkillNames.map((name) => install(base, name)));
  const skills = [], errors = [];
  for (const [index, result] of results.entries()) {
    if (result.status === "fulfilled") skills.push(result.value);
    else errors.push(externalSkillNames[index] + " — " + result.reason.message);
  }
  return { skills, errors };
}
