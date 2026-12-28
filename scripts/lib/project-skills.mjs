/**
 * 플러그인에 고정한 공개 Git 커밋에서 현재 작업 트리에 없는 스킬만 설치한다.
 * 프로젝트의 잠금 파일, 사용자 홈과 기존 스킬은 수정하지 않는다.
 * @module project-skills
 */
import { execFile, execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { gitEnvironment, isPluginSource, resolveRepositoryIdentity } from "./repositories.mjs";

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
  const { root } = resolveRepositoryIdentity(repository);
  if (root === plugin || isPluginSource(root)) return { root, parts: ["skills"] };
  const parts = [".agents", "plugins", "blacktokki-agent-plugin"];
  if (join(root, ...parts) === plugin) throw new Error("설치본의 스킬 폴더와 외부 스킬 경로가 겹칩니다");
  return { root, parts: [...parts, "skills"] };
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

// 원격 저장소를 checkout하지 않고 일반 파일과 실행 파일만 복사한다.
function materialize(git, stage, name, pin) {
  const tree = pin.commit + ":" + (pin.directory === "." ? "" : pin.directory);
  const files = git("ls-tree", "-rz", tree).toString("utf8").split("\0").filter(Boolean);
  if (pin.includeLicense) files.push(git("ls-tree", pin.commit, "--", "LICENSE").toString("utf8").trimEnd());
  for (const file of files) {
    const match = file.match(/^(100644|100755) blob ([0-9a-f]{40})\t([^\0\r\n\\]+)$/u);
    if (!match || match[3].split("/").some((part) => !part || [".", "..", ".git"].includes(part.toLowerCase()))) {
      throw new Error(name + "에 설치할 수 없는 파일이 있습니다");
    }
    const path = join(stage, match[3]);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, git("cat-file", "blob", match[2]), { flag: "wx", mode: match[1] === "100755" ? 0o755 : 0o644 });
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
  if (stat(target)) return { name, path: validateSkill(target, name), installed: false };
  const scratch = mkdtempSync(join(tmpdir(), "agent-skill-"));
  const env = { ...gitEnvironment(), GIT_TERMINAL_PROMPT: "0" };
  const git = (...args) => execFileSync("git", ["-C", scratch, ...args], {
    env, timeout: 10000, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 8 * 1024 * 1024,
  });
  let stage;
  try {
    git("init", "--bare", "--quiet");
    try {
      await run("git", ["-C", scratch, "-c", "fetch.fsckObjects=true", "fetch", "--quiet", "--no-tags", "--depth=1",
        "https://github.com/" + pin.source + ".git", pin.commit], {
        timeout: 45000, env,
      });
    } catch {
      throw new Error(name + "의 고정 커밋을 가져오지 못했습니다. 네트워크와 Git 접근 권한을 확인하세요");
    }
    if (git("rev-parse", "FETCH_HEAD").toString().trim() !== pin.commit) throw new Error("다운로드한 커밋이 다릅니다");
    location(base, name, true);
    stage = mkdtempSync(join(dirname(target), ".install-" + name + "-"));
    materialize(git, stage, name, pin);
    location(base, name);
    try {
      if (!stat(target)) {
        renameSync(stage, target);
        stage = undefined;
      }
    } catch (error) {
      if (!["EEXIST", "ENOTEMPTY"].includes(error.code)) throw error;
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
 * @throws {Error} Git 작업 트리를 확인할 수 없는 경우
 */
export function pendingProjectSkills(repository) {
  const base = installationBase(repository);
  return externalSkillNames.filter((name) => {
    try { validateSkill(location(base, name), name); return false; }
    catch { return true; }
  });
}

/**
 * @param {string} repository 설치할 Git 작업 트리 안의 경로
 * @returns {Promise<{skills: object[], errors: string[]}>} 스킬별 경로와 실패 사유
 * @throws {Error} Git 작업 트리를 확인할 수 없을 때
 */
export async function ensureProjectSkills(repository) {
  const base = installationBase(repository);
  const results = await Promise.allSettled(externalSkillNames.map((name) => install(base, name)));
  const skills = [], errors = [];
  for (const [index, result] of results.entries()) {
    if (result.status === "fulfilled") skills.push(result.value);
    else errors.push(externalSkillNames[index] + " — " + result.reason.message);
  }
  return { skills, errors };
}
