/** 작업 트리별 스킬과 세션 작업공간의 로컬 기록 경계. 경로 조회와 세션 시작은 파일을 쓰지 않는다. */
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import pins from "../../rules/external-skills.json" with { type: "json" };

export const pluginPath = ".agents/plugins/blacktokki-agent-plugin";
export const worklogParts = [...pluginPath.split("/"), "docs", "worklogs"];
const worklogs = "/" + worklogParts.join("/") + "/";

/**
 * @param {string} root 설치를 요청한 실제 작업공간 경로
 * @returns {boolean} 상위 Git 작업 트리에 속하지 않고 플러그인이 직접 설치된 폴더인지 여부
 * @throws {Error} 경로를 검사할 수 없는 경우
 */
export function isWorkspaceInstall(root) {
  const manifest = join(root, pluginPath, "plugin.json");
  if (!lstatSync(manifest, { throwIfNoEntry: false })?.isFile() || realpathSync(manifest) !== manifest) return false;
  for (let path = root; ; path = dirname(path)) {
    if (lstatSync(join(path, ".git"), { throwIfNoEntry: false })) return false;
    if (dirname(path) === path) return true;
  }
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
 * 설치·준비할 때만 필요한 규칙을 기존 .gitignore 끝에 추가한다.
 * @param {{root:string, originalRoot:string}} identity 확인한 현재 작업 트리와 Git 원본
 * @param {string[]} linkedSkills 저장소별 설치에서 연결하는 내장 스킬 이름
 * @returns {void}
 * @throws {Error} 이름이나 제외 파일이 안전하지 않거나 쓰기에 실패한 경우
 */
export function ensureLocalIgnores({ root, originalRoot }, linkedSkills = []) {
  const rules = Object.keys(pins).map((name) => {
    if (!/^[a-z0-9-]+$/u.test(name)) throw new Error("외부 스킬 이름이 잘못됐습니다");
    return "/.agents/skills/" + name + "/";
  });
  // 디렉터리 심볼릭 링크는 끝에 슬래시가 있는 규칙으로 제외되지 않는다.
  for (const name of linkedSkills) {
    if (!/^[a-z0-9-]+$/u.test(name)) throw new Error("내장 스킬 이름이 잘못됐습니다");
    rules.push("/.agents/skills/" + name);
  }
  addRules(root, [...rules, "/.agents/skills/.install-*/", worklogs, "/.agents/plugins/.blacktokki-run-*/"]);
  if (originalRoot !== root) addRules(originalRoot, [worklogs]);
}
