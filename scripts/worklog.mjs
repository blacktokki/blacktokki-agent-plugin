/**
 * 현재 작업 브랜치의 worklog 경로를 계산하고 문서 경계를 검증합니다.
 * metadata 명령만 로컬 세션으로 브랜치별 Markdown YAML과 JSON을 갱신하며 Git은 변경하지 않습니다.
 * @module worklog
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import { lstat, readFile, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep, toNamespacedPath } from "node:path";
import { fileURLToPath } from "node:url";

import externalSkills from "../rules/external-skills.json" with { type: "json" };
import { classifySensitiveKinds } from "./lib/redaction.mjs";
import { gitEnvironment, resolveRepositoryIdentity } from "./lib/repositories.mjs";
import { projectWorkspace, unprotectedDataPaths, worklogParts } from "./lib/project-data.mjs";
import { worklogFilename } from "./lib/worklog-lib.mjs";

export { worklogFilename };

// worklog_path와 수동 평가에서 주제별로 같은 지침을 사용한다.
export const WORKLOG_DIRECTION_GUIDANCE = [
  "문제가 반복되거나 중요한 선택이 남으면 대화·설계 결정과 path의 관련 기록을 참고하세요. 현재 요청을 우선하고 범위와 전제가 맞는 결정만 이어받으세요.",
  "기존 구현으로 해결 가능한지 먼저 보세요. 반복된 문제는 공통 원인이 있는지 확인하고 국소 수정과 원인 해소 방안의 재발 위험과 장기 비용을 비교하세요.",
  "새 추상화는 함께 바뀌는 규칙과 기대 효과를 확인하고 도입·유지 비용이 더 크면 위험과 단순한 대안을 제시하세요. 승인된 범위에서 필요한 부분만 수정하세요.",
  "사용자 제안과 권장안의 근거와 반례를 호출부·테스트로 검증하세요. 판단 이유를 물으면 전제를 다시 확인해 설명하고 질문만으로 수정하지 마세요.",
  "동작이나 유지 비용이 크게 갈리고 기준이 미정일 때만 권장 이유와 대안의 영향을 제시해 한 번에 물으세요. 답을 기다리는 동안 선택과 무관한 작업만 진행하세요.",
  "조회만 할 때는 파일을 바꾸지 마세요. 읽기 전용 작업과 detached HEAD에서는 기록을 생략하세요.",
  "직접 수정한 작업에서 질답으로 방향을 확정한 경우에만 요약과 변경 사항 사이에 ### 개발 방향을 넣고 질문·사용자의 결정·적용 범위를 요약하세요.",
  "별도 지정이 없으면 이번 작업에만 적용하고 이유는 사용자가 밝힌 경우만 적으세요. 대화 원문이나 추측은 남기지 마세요.",
].join(" ");

export const WORKLOG_LINK_GUIDANCE = [
  "링크는 본문과 대상 문단의 뜻이 일치하고 표시명만으로 대상을 구별할 수 있을 때만 추가하세요. 기존 표시명을 재사용할 때도 같은 기준을 적용하세요.",
  "일반 명사나 다른 기록에서 뜻이 달라지는 표현은 원문의 수식어까지 포함하세요. 원문을 바꿔야만 대상을 구별할 수 있다면 평문으로 두세요.",
].join(" ");

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const SOURCE_FILE_PATTERN = /\.(?:java|py|mjs|cjs|js|jsx|ts|tsx|html|css|scss|vue|sh|bash|gradle|kt|kts)$/iu;

/**
 * 대상 저장소에서 인수 배열로 Git을 실행하고 실패를 그대로 전달합니다.
 * @param {string} repositoryRoot 저장소 경로
 * @param {string[]} args Git 인수
 * @returns {string} 표준 출력
 */
function git(repositoryRoot, args) {
  return execFileSync("git", ["-C", repositoryRoot, ...args], {
    env: gitEnvironment(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  });
}

/**
 * NUL 구분 경로 목록을 배열로 반환합니다.
 * @param {string} output Git 출력
 * @returns {string[]} 변경 경로
 */
function nulPaths(output) {
  return output.split("\0").filter(Boolean);
}

/**
 * 자동 설치와 동일한 미추적 외부 소스만 작업 기록 대조에서 제외한다.
 * @param {string} root Git 작업 트리의 실제 경로
 * @param {string} path Git이 보고한 미추적 파일의 상대 경로
 * @returns {boolean} 설치 위치와 고정 커밋의 원본 내용이 모두 일치하는지 여부
 * @throws {Error} 대조할 파일을 읽지 못한 경우
 */
function unchangedDependency(root, path) {
  const match = /^\.agents\/skills\/([^/]+)\/(.+)$/u.exec(path);
  if (!match) return false;
  const expected = externalSkills[match[1]]?.sourceSha256?.[match[2]];
  if (typeof expected !== "string") return false;
  const file = join(root, path);
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > 8 * 1024 * 1024 || realpathSync(file) !== file) return false;
  return createHash("sha256").update(readFileSync(file)).digest("hex") === expected;
}

/**
 * 현재 작업 트리의 미커밋 소스 경로를 모읍니다. 로컬 기록이 없는 과거 커밋은 검사하지 않습니다.
 * @param {string} repositoryRoot 저장소 경로
 * @returns {string[]} 중복을 제거한 저장소 상대 소스 경로
 */
export function changedSourceFiles(repositoryRoot) {
  const paths = nulPaths(git(repositoryRoot, ["diff", "--name-only", "-z"]));
  paths.push(...nulPaths(git(repositoryRoot, ["diff", "--cached", "--name-only", "-z"])));
  const untracked = nulPaths(git(repositoryRoot, ["ls-files", "--others", "--exclude-standard", "-z"]));
  paths.push(...untracked.filter((path) => !unchangedDependency(repositoryRoot, path)));
  return [...new Set(paths.filter((path) => SOURCE_FILE_PATTERN.test(path)))].sort();
}

/**
 * 날짜별 변경 사항 절에 인라인 코드로 적힌 경로를 찾습니다.
 * @param {string} content worklog 본문
 * @returns {Set<string>} 기록된 경로
 */
function recordedSourceFiles(content) {
  const paths = new Set();
  const sections = content.replaceAll("\r\n", "\n").split(/^## \d{4}-\d{2}-\d{2} .+$/gmu).slice(1);
  for (const section of sections) {
    const headings = [...section.matchAll(/^### (.+)$/gmu)];
    const changes = headings.find((heading) => /변경|수정/u.test(heading[1]));
    if (!changes) continue;
    const nextHeading = headings.find((heading) => heading.index > changes.index);
    const body = section.slice(changes.index + changes[0].length, nextHeading?.index ?? section.length);
    for (const path of body.matchAll(/`([^`\r\n]+)`/gu)) paths.add(path[1]);
  }
  return paths;
}

/**
 * 세션의 기준 폴더에서 기록 루트를 확인한다. 경로 조회는 파일을 만들지 않는다.
 * @param {string} [workspace] 세션 시작 경로. 생략 시 실행 환경의 작업공간 또는 현재 경로
 * @returns {string} 공통 worklogs 절대 경로
 * @throws {Error} 작업공간이 없거나 하위 디렉터리에 링크가 있는 경우
 */
export function workspaceWorklogs(workspace = process.env.BLACKTOKKI_WORKSPACE || process.cwd()) {
  assert(typeof workspace === "string" && workspace.trim(), "작업공간 경로가 필요합니다");
  let path = realpathSync(resolve(workspace));
  assert(lstatSync(path).isDirectory(), "작업공간은 실제 디렉터리여야 합니다");
  for (const part of worklogParts) {
    path = join(path, part);
    const entry = lstatSync(path, { throwIfNoEntry: false });
    assert(!entry || (entry.isDirectory() && realpathSync(path) === path), "worklog 경로는 실제 디렉터리여야 합니다");
  }
  return path;
}

/**
 * @param {string} repositoryPath Git 작업 트리 경로
 * @param {string} [workspace] 세션 시작 경로
 * @returns {string} 저장소별 기록 경로. 직접 연결한 폴더는 Git 원본 쪽 실경로를 반환한다.
 * @throws {Error} Git 원본을 확인할 수 없거나 링크가 해당 원본의 기록 폴더를 직접 가리키지 않는 경우
 */
export function worklogDirectory(repositoryPath, workspace) {
  return repositoryDirectory(resolveRepositoryIdentity(repositoryPath), workspace);
}

/**
 * 단일 저장소의 기록에 적용할 경로와 보호 범위를 함께 결정한다. 전체 지표 집계는 지정된 작업공간에 한정한다.
 * @param {string} repositoryPath Git 작업 트리 경로
 * @param {string} [workspace] 세션 시작 경로
 * @returns {{identity: ReturnType<typeof resolveRepositoryIdentity>, workspace: string, directory: string}} 원본과 기록 경로
 * @throws {Error} 원본이나 안전한 기록 경로를 확인할 수 없는 경우
 */
export function worklogLocation(repositoryPath, workspace = process.env.BLACKTOKKI_WORKSPACE || process.cwd()) {
  const identity = resolveRepositoryIdentity(repositoryPath);
  assert(typeof workspace === "string" && workspace.trim(), "작업공간 경로가 필요합니다");
  const root = projectWorkspace(realpathSync(resolve(workspace)), identity);
  return { identity, workspace: root, directory: repositoryDirectory(identity, root) };
}

function repositoryDirectory({ name, originalRoot }, workspace) {
  const central = workspaceWorklogs(workspace);
  const path = join(central, name);
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (entry?.isSymbolicLink()) {
    // 링크를 따라 원본을 추정하지 않는다. Git이 확인한 표준 위치와 직접 연결 및 실경로를 모두 대조한다.
    const expected = join(workspaceWorklogs(originalRoot), name);
    const target = resolve(central, readlinkSync(path));
    assert(toNamespacedPath(target) === toNamespacedPath(expected)
      && lstatSync(expected, { throwIfNoEntry: false })?.isDirectory()
      && realpathSync(path) === expected, "worklog 링크는 Git 원본의 같은 저장소별 실제 디렉터리를 직접 가리켜야 합니다");
    return expected;
  }
  assert(!entry || entry.isDirectory() && realpathSync(path) === path, "worklog 경로는 실제 디렉터리여야 합니다");
  return path;
}

/**
 * 작업공간에서 Git 원본과 브랜치별 worklog 경로를 계산합니다.
 * @param {string} repositoryPath Git 작업 트리 경로
 * @param {string} [selectedBranch] 현재 checkout과 다른 조사 대상 브랜치
 * @param {string} [workspace] 세션 시작 경로
 * @param {{checkProtection?: boolean}} [options] 기록과 지표의 Git 보호 여부도 조회할지 지정
 * @throws {Error} 브랜치 또는 기록 경로가 안전하지 않은 경우
 * @returns {{repository: string, branch: string, path: string, unprotectedPaths?: string[]}} 현재 대상
 */
export function worklogTarget(repositoryPath, selectedBranch, workspace, { checkProtection = false } = {}) {
  const { identity, workspace: root, directory } = worklogLocation(repositoryPath, workspace);
  const repositoryRoot = identity.root;
  const repository = identity.name;
  const branch = selectedBranch ?? git(repositoryRoot, ["branch", "--show-current"]).trim();
  assert(branch, "detached HEAD에서는 브랜치별 worklog을 기록할 수 없습니다");
  git(repositoryRoot, ["check-ref-format", "--branch", branch]);
  const path = join(directory, worklogFilename(branch));
  const entry = lstatSync(path, { throwIfNoEntry: false });
  assert(!entry || (entry.isFile() && entry.nlink === 1), "worklog 경로는 실제 파일이어야 합니다");
  const target = { repository, branch, path };
  if (checkProtection) target.unprotectedPaths = unprotectedDataPaths(root, [directory], [path]);
  return target;
}

/**
 * 브랜치별 worklog의 서술형 작업 기록과 민감정보 경계를 검증합니다.
 * @param {string} content Markdown 본문
 * @param {string} branch 작업 브랜치
 * @returns {number} 작업 항목 수
 */
export function validateWorklogContent(content, branch) {
  if (typeof content === "string") content = content.replaceAll("\r\n", "\n").replace(/^---\n[\s\S]*?\n---\n\s*/u, "");
  assert(typeof content === "string" && content.startsWith(`# Worklog: ${branch}\n`), "worklog H1에 작업 브랜치를 기록해야 합니다");
  const entries = content.match(/^## \d{4}-\d{2}-\d{2} .+$/gmu) ?? [];
  assert(entries.length > 0, "worklog에 날짜와 작업명을 가진 기록이 필요합니다");
  for (const entry of entries) {
    const date = entry.slice(3, 13);
    const parsed = new Date(`${date}T00:00:00.000Z`);
    assert(!Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date, "worklog 작업 날짜가 올바르지 않습니다");
  }
  const sections = content.split(/^## \d{4}-\d{2}-\d{2} .+$/gmu).slice(1);
  for (const [index, section] of sections.entries()) {
    const headings = [...section.matchAll(/^### (.+)$/gmu)];
    const introduction = section.slice(0, headings[0]?.index ?? section.length).replace(/^---$/gmu, "").trim();
    assert(introduction && !/^[-*] (?:저장소|요청|수행|검증|결과|남은 사항):/mu.test(introduction), `${index + 1}번째 작업 기록에 결과 요약 문장이 필요합니다`);
    const changes = headings.find((heading) => /변경|수정/u.test(heading[1]));
    const verification = headings.find((heading) => /검증/u.test(heading[1]));
    assert(changes, `${index + 1}번째 작업 기록에 변경 사항 절이 필요합니다`);
    assert(verification && verification.index > changes.index, `${index + 1}번째 작업 기록에 변경 사항 뒤의 검증 결과 절이 필요합니다`);
    for (const [heading, label] of [[changes, "변경 사항"], [verification, "검증 결과"]]) {
      const bodyStart = heading.index + heading[0].length;
      const nextHeading = headings.find((candidate) => candidate.index > heading.index);
      const body = section.slice(bodyStart, nextHeading?.index ?? section.length).replace(/^---$/gmu, "").trim();
      assert(body, `${index + 1}번째 작업 기록의 ${label} 내용이 비어 있습니다`);
    }
  }
  const { blockingKinds, reviewKinds } = classifySensitiveKinds(content);
  assert(!blockingKinds.length && !reviewKinds.length, `worklog에 민감정보가 있습니다: ${[...blockingKinds, ...reviewKinds].join(", ")}`);
  return entries.length;
}

/** @returns {number} tab stop을 네 칸으로 계산한 Markdown 들여쓰기 너비 */
function indentationWidth(text) {
  return [...text].reduce((column, character) => column + (character === "\t" ? 4 - column % 4 : 1), 0);
}

/**
 * 본문·제목에서 frontmatter와 코드 블록을 제외한다. 목록 본문 들여쓰기는 유지한다.
 * @param {string} content Markdown 본문
 * @param {{includeQuotes?: boolean}} [options] 인용문도 본문에 포함할지 여부
 * @returns {string[]} 실제 코드를 빈 줄로 바꾼 본문
 */
export function proseLines(content, { includeQuotes = true } = {}) {
  content = content.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u, "");
  let fence = null;
  const lists = [];
  return content.split(/\r?\n/u).map((line) => {
    const quote = line.match(/^(?: {0,3}>[ \t]?)+/u)?.[0] ?? "";
    const quoteDepth = quote.split(">").length - 1;
    line = line.slice(quote.length);
    if (fence && quoteDepth < fence.quoteDepth) fence = null;
    const indent = indentationWidth(line.match(/^[ \t]*/u)[0]);
    if (!line.trim()) return "";
    while (lists.length && indent < lists.at(-1)) lists.pop();
    const listIndent = lists.at(-1) ?? 0;
    const code = indent >= listIndent + 4;
    const marker = line.match(/^[ \t]*(`{3,}|~{3,})(.*)$/u);
    if (fence && indent < fence.listIndent) fence = null;
    if (fence) {
      if (!code && quoteDepth === fence.quoteDepth && marker && marker[1][0] === fence.marker[0] && marker[1].length >= fence.marker.length && !marker[2].trim()) fence = null;
      return "";
    }
    if (code) return "";
    const list = line.match(/^[ \t]*(?:[-+*]|\d{1,9}[.)])([ \t]+)/u);
    if (list) lists.push(indentationWidth(list[0]));
    const opening = marker ?? (list && line.slice(list[0].length).match(/^(`{3,}|~{3,})(.*)$/u));
    if (opening) { fence = { marker: opening[1], quoteDepth, listIndent: lists.at(-1) ?? 0 }; return ""; }
    return !includeQuotes && quoteDepth ? "" : line;
  });
}

/** @returns {number} 일치하는 backtick 코드 span의 끝, 없으면 시작 marker의 끝 */
function codeSpanEnd(text, start) {
  const marker = text.slice(start).match(/^`+/u)[0];
  let cursor = start + marker.length;
  const blankLine = text.slice(cursor).search(/\n[ \t]*\n/u);
  const paragraphEnd = blankLine < 0 ? text.length : cursor + blankLine;
  while ((cursor = text.indexOf(marker, cursor)) >= 0 && cursor < paragraphEnd) {
    if (text[cursor - 1] !== "`" && text[cursor + marker.length] !== "`") return cursor + marker.length;
    cursor += marker.length;
  }
  return start + marker.length;
}

/** @returns {number} escape와 코드 span을 제외하고 짝이 맞는 대괄호 위치, 없으면 -1 */
function closingBracket(text, start) {
  let depth = 1;
  for (let cursor = start + 1; cursor < text.length; cursor++) {
    if (text[cursor] === "\\") { cursor++; continue; }
    if (text[cursor] === "`") { cursor = codeSpanEnd(text, cursor) - 1; continue; }
    if (text[cursor] === "[") depth++;
    if (text[cursor] === "]" && --depth === 0) return cursor;
  }
  return -1;
}

/**
 * 일반·angle 목적지와 선택적 title을 읽는다. 불완전하거나 미지원인 링크형 구문은 실패한다.
 * @param {string} text 코드 블록을 제외한 Markdown
 * @param {number} start 목적지 시작 위치
 * @param {boolean} inline 인라인 링크이면 닫는 괄호, 참조 정의이면 줄 끝을 확인한다
 * @returns {{href: string, end: number}} 목적지와 구문 끝
 */
function linkDestination(text, start, inline) {
  let cursor = start;
  while (/\s/u.test(text[cursor] ?? "") && cursor < text.length) cursor++;
  let href = "";
  if (text[cursor] === "<") {
    cursor++;
    while (cursor < text.length && text[cursor] !== ">") {
      assert(!/[\r\n<]/u.test(text[cursor]), "지원하지 않는 Markdown 링크 목적지 구문입니다");
      if (text[cursor] === "\\" && /[!"#$%&'()*+,\-./:;<=>?@[\]\\^_`{|}~]/u.test(text[cursor + 1] ?? "")) cursor++;
      href += text[cursor++];
    }
    assert(text[cursor++] === ">", "지원하지 않는 Markdown 링크 목적지 구문입니다");
  } else {
    let depth = 0;
    while (cursor < text.length && !/\s/u.test(text[cursor])) {
      const character = text[cursor];
      if (character === "\\" && /[!"#$%&'()*+,\-./:;<=>?@[\]\\^_`{|}~]/u.test(text[cursor + 1] ?? "")) {
        href += text[cursor + 1]; cursor += 2; continue;
      }
      if (character === ")" && !depth) break;
      if (character === "(") depth++;
      if (character === ")") depth--;
      assert(character !== "<" && character !== ">", "지원하지 않는 Markdown 링크 목적지 구문입니다");
      href += character;
      cursor++;
    }
    assert(depth === 0, "지원하지 않는 Markdown 링크 목적지 구문입니다");
  }
  const destinationEnd = cursor;
  while (/\s/u.test(text[cursor] ?? "") && cursor < text.length) cursor++;
  const delimiter = text[cursor];
  if (cursor > destinationEnd && (delimiter === '"' || delimiter === "'" || delimiter === "(")) {
    const close = delimiter === "(" ? ")" : delimiter;
    cursor++;
    while (cursor < text.length && text[cursor] !== close) {
      if (text[cursor] === "\\") cursor++;
      cursor++;
    }
    assert(text[cursor++] === close, "지원하지 않는 Markdown 링크 title 구문입니다");
  } else if (!inline) {
    cursor = destinationEnd;
  }
  if (inline) {
    while (/\s/u.test(text[cursor] ?? "") && cursor < text.length) cursor++;
    assert(text[cursor++] === ")", "지원하지 않는 Markdown 링크 구문입니다");
  } else {
    while (/[ \t]/u.test(text[cursor] ?? "") && cursor < text.length) cursor++;
    assert(cursor === text.length || text[cursor] === "\n", "지원하지 않는 Markdown 참조 정의 구문입니다");
  }
  return { href, end: cursor };
}

/** @returns {string} escape·공백·대소문자를 정규화한 Markdown 참조 표시명 */
function referenceLabel(label) {
  return label.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\]\\^_`{|}~])/gu, "$1").trim().replace(/\s+/gu, " ").toLowerCase();
}

/**
 * 일반·참조형 Markdown 링크를 읽고 코드·이미지·미정의 참조를 제외한다.
 * @param {string} content Markdown 본문
 * @returns {{text: string, links: {href: string, label: string, start: number, end: number}[]}} 본문과 링크 위치
 * @throws {Error} 지원하지 않는 HTML 링크나 끝까지 읽을 수 없는 링크형 구문일 때
 */
function markdownLinks(content) {
  const lines = proseLines(content);
  let text = lines.join("\n");
  const definitions = new Map();
  const excluded = [];
  const codeSpans = [];
  for (let cursor = 0; cursor < text.length; cursor++) {
    if (text[cursor] === "\\") { cursor++; continue; }
    if (text[cursor] !== "`") continue;
    const end = codeSpanEnd(text, cursor);
    codeSpans.push([cursor, end]);
    cursor = end - 1;
  }
  for (const match of text.matchAll(/^[ \t]*\[((?:\\[^\n]|[^\]\\\n])+)\]:[ \t]*/gmu)) {
    if ([...excluded, ...codeSpans].some(([start, end]) => match.index >= start && match.index < end)) continue;
    const destination = linkDestination(text, match.index + match[0].length, false);
    const label = referenceLabel(match[1]);
    if (!definitions.has(label)) definitions.set(label, destination.href);
    excluded.push([match.index, destination.end]);
  }
  for (const [start, end] of excluded.toReversed()) text = text.slice(0, start) + text.slice(start, end).replace(/[^\n]/gu, " ") + text.slice(end);
  const links = [];
  for (let cursor = 0; cursor < text.length; cursor++) {
    if (text[cursor] === "\\") { cursor++; continue; }
    if (text[cursor] === "`") { cursor = codeSpanEnd(text, cursor) - 1; continue; }
    if (text[cursor] === "<") assert(!/^<a\b[^>]*\bhref\s*=/iu.test(text.slice(cursor)), "HTML 링크는 지원하지 않습니다. Markdown 링크를 사용해야 합니다");
    if (text[cursor] !== "[") continue;
    const close = closingBracket(text, cursor);
    if (close < 0) continue;
    const label = text.slice(cursor + 1, close);
    let end = close + 1, href;
    if (text[end] === "(") {
      const destination = linkDestination(text, end + 1, true);
      ({ href, end } = destination);
    } else {
      let reference = label;
      if (text[end] === "[") {
        const referenceEnd = closingBracket(text, end);
        if (referenceEnd < 0) continue;
        reference = text.slice(end + 1, referenceEnd) || label;
        end = referenceEnd + 1;
      }
      href = definitions.get(referenceLabel(reference));
    }
    if (href !== undefined) {
      for (let nested = 0; nested < label.length; nested++) {
        if (label[nested] === "\\") { nested++; continue; }
        if (label[nested] === "`") { nested = codeSpanEnd(label, nested) - 1; continue; }
        if (label[nested] !== "[" || label[nested - 1] === "!") continue;
        const nestedClose = closingBracket(label, nested);
        if (nestedClose < 0) continue;
        const nestedLabel = label.slice(nested + 1, nestedClose);
        const referenceEnd = label[nestedClose + 1] === "[" ? closingBracket(label, nestedClose + 1) : -1;
        const reference = referenceEnd < 0 ? nestedLabel : label.slice(nestedClose + 2, referenceEnd) || nestedLabel;
        assert(label[nestedClose + 1] !== "(" && !definitions.has(referenceLabel(reference)), "중첩된 Markdown 링크는 지원하지 않습니다");
      }
    }
    let image = text[cursor - 1] === "!";
    if (image) {
      let escapes = 0;
      for (let index = cursor - 2; text[index] === "\\"; index--) escapes++;
      image = escapes % 2 === 0;
    }
    if (href !== undefined && !image) links.push({ href, label, start: cursor, end });
    if (href !== undefined) cursor = end - 1;
  }
  return { text, links };
}

function headingAnchors(content) {
  const parsed = markdownLinks(content);
  let rendered = parsed.text;
  for (const link of parsed.links.toReversed()) rendered = rendered.slice(0, link.start) + link.label + rendered.slice(link.end);
  const used = new Set();
  for (const line of rendered.split("\n")) {
    const heading = line.match(/^ {0,3}(#{1,6}) (.+?)(?:[ \t]+#+)?[ \t]*$/u);
    if (!heading) continue;
    // 일반 문서와 worklog 모두 GitHub/VS Code의 제목 앵커를 사용한다.
    const text = heading[2].replace(/<[^>]*>/gu, "")
      .replace(/(^|[ \t])([*_]{1,3})(.+?)\2(?=[ \t]|$)/gu, "$1$3");
    const base = text.toLowerCase().replace(/[^\p{L}\p{M}\p{N} _-]/gu, "").replaceAll(" ", "-");
    let slug = base, suffix = 0;
    while (used.has(slug)) slug = `${base}-${++suffix}`;
    used.add(slug);
  }
  return used;
}

/**
 * docs 안의 Markdown 문서와 선택적 제목 앵커를 읽기 전용으로 검사합니다.
 * 일반·참조형 링크를 읽으며 코드·이미지·외부 URL은 제외합니다. 기존 링크도 docs 경계를 적용합니다.
 * @param {string} content 검사할 Markdown 본문
 * @param {string} path 삽입 문서의 절대 경로
 * @param {string} docsRoot 플러그인 원본 docs 디렉터리의 절대 경로
 * @returns {Promise<number>} 확인한 docs 내부 로컬 파일 링크 수
 * @throws {Error} 문서 경계·실제 파일·ATX 제목·URI 검사에 실패하거나 링크 구문을 지원하지 않을 때
 */
export async function validateDocsLinks(content, path, docsRoot) {
  docsRoot = resolve(docsRoot);
  assert(basename(docsRoot) === "docs", "문서 링크의 경계는 플러그인 원본 docs여야 합니다");
  return validateLocalLinks(content, resolve(path), docsRoot);
}

async function validateLocalLinks(content, path, root) {
  const boundary = basename(root);
  const inside = (target) => {
    const local = relative(root, target);
    return local && !isAbsolute(local) && local !== ".." && !local.startsWith(`..${sep}`);
  };
  const checked = new Set();
  const requireFile = async (target) => {
    assert(inside(target), `문서 링크가 ${boundary} 범위를 벗어났습니다`);
    if (checked.has(target)) return;
    const parts = relative(root, target).split(sep);
    for (let index = 0; index < parts.length; index++) {
      const directory = join(root, ...parts.slice(0, index));
      const stat = await lstat(directory);
      assert(stat.isDirectory() && !stat.isSymbolicLink(), "문서 링크 상위 경로는 실제 디렉터리여야 합니다");
    }
    const stat = await lstat(target);
    assert(stat.isFile() && stat.nlink === 1 && await realpath(target) === target, `문서 링크 대상은 ${boundary} 안의 실제 파일이어야 합니다`);
    checked.add(target);
  };
  assert(/\.md$/iu.test(path), `삽입 문서는 ${boundary} 안의 Markdown 파일이어야 합니다`);
  await requireFile(path);
  const anchors = new Map([[path, headingAnchors(content)]]);
  let count = 0;
  for (const { href } of markdownLinks(content).links) {
    assert(!/^(?:file:|[a-z]:[\\/])/iu.test(href), `문서 링크는 ${boundary} 안의 상대 경로여야 합니다`);
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/iu.test(href)) continue;
    const hash = href.indexOf("#");
    let filename, fragment;
    try {
      filename = decodeURIComponent(hash < 0 ? href : href.slice(0, hash));
      fragment = hash < 0 ? undefined : decodeURIComponent(href.slice(hash + 1));
    } catch { throw new Error("문서 링크의 URI 인코딩이 올바르지 않습니다"); }
    assert(!/^(?:file:|[a-z]:[\\/])/iu.test(filename) && !isAbsolute(filename) && !filename.includes("\\") && !filename.includes("\0"), `문서 링크는 ${boundary} 안의 상대 경로여야 합니다`);
    const target = filename ? resolve(dirname(path), filename) : path;
    await requireFile(target);
    if (!/\.md$/iu.test(target)) {
      count++;
      continue;
    }
    if (!anchors.has(target)) {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await readFile(target));
      anchors.set(target, headingAnchors(text));
    }
    if (fragment !== undefined) assert(anchors.get(target).has(fragment), "문서 링크 대상의 제목 앵커가 없습니다");
    count++;
  }
  return count;
}

/**
 * 작업 기록 본문의 링크를 해당 기록이 속한 data/worklogs 안에서만 검사합니다.
 * @param {string} content worklog Markdown 본문
 * @param {string} path data/worklogs/<저장소명> 아래 worklog의 절대 경로
 * @returns {Promise<number>} 확인한 작업 기록 내부 문서 링크 수
 * @throws {Error} 문서 경계·파일·제목 검사에 실패할 때
 */
export async function validateWorklogLinks(content, path) {
  path = resolve(path);
  const root = dirname(dirname(path));
  assert(basename(root) === "worklogs" && basename(dirname(root)) === "data", "작업 기록의 경계는 data/worklogs여야 합니다");
  return validateLocalLinks(content, path, root);
}

/**
 * worklog의 위치, 브랜치, 작업별 기록과 민감정보 경계를 검증합니다.
 * @param {string} repositoryPath Git 작업 트리 경로
 * @param {string} [selectedBranch] 현재 checkout과 다른 조사 대상 브랜치
 * @param {string} [workspace] 세션 시작 경로
 * @throws {Error} 작업 기록이나 링크에 오류가 있는 경우
 * @returns {Promise<{status: "OK", repository: string, branch: string, entries: number, links: number, path: string}>} 검증 결과
 */
export async function validateWorklog(repositoryPath, selectedBranch, workspace) {
  const { record } = await readValidatedWorklog(worklogTarget(repositoryPath, selectedBranch, workspace));
  return record;
}

// 형식 검증과 파일 대조가 같은 본문을 사용하도록 한다. 본문은 응답에 포함하지 않는다.
async function readValidatedWorklog(target) {
  const directory = dirname(target.path);
  for (const path of [dirname(directory), directory]) {
    const metadata = await lstat(path);
    assert(metadata.isDirectory() && !metadata.isSymbolicLink(), "worklog 상위 경로는 실제 디렉터리여야 합니다");
  }
  const metadata = await lstat(target.path);
  assert(metadata.isFile() && !metadata.isSymbolicLink(), "worklog 경로는 실제 파일이어야 합니다");
  assert(await realpath(target.path) === target.path, "worklog 실경로가 중앙 기록 경계를 벗어났습니다");
  assert(basename(target.path) === worklogFilename(target.branch), "worklog 파일명이 작업 브랜치와 다릅니다");
  const content = await readFile(target.path, "utf8");
  const entries = validateWorklogContent(content, target.branch);
  const links = await validateWorklogLinks(content, target.path);
  return { record: { status: "OK", ...target, entries, links }, content };
}

/**
 * 현재 작업 트리의 미커밋 소스 변경이 브랜치별 worklog에 기록됐는지 확인합니다.
 * @param {string} repositoryPath Git 작업 트리 경로
 * @param {string} [selectedBranch] 조사 대상 작업 브랜치
 * @param {string} [workspace] 세션 시작 경로
 * @param {{ requireRecord?: boolean }} [options] requireRecord가 true이면 변경이 없어도 기록을 검증하고 항목·링크 수를 함께 반환합니다.
 * @throws {Error} 현재 브랜치와 다르거나 기록 검증에 실패하거나 변경 파일이 누락된 경우
 * @returns {Promise<{status: "OK"|"SKIPPED", repository: string, branch: string, changedFiles: string[], path?: string, entries?: number, links?: number, reason?: string}>} 대조 결과
 */
export async function checkWorklogCoverage(repositoryPath, selectedBranch, workspace, { requireRecord = false } = {}) {
  const identity = resolveRepositoryIdentity(repositoryPath);
  const target = worklogTarget(repositoryPath, selectedBranch, workspace);
  assert(target.branch === git(identity.root, ["branch", "--show-current"]).trim(), "worklog 대조는 현재 checkout 브랜치만 검사합니다");
  const changedFiles = changedSourceFiles(identity.root);
  if (!changedFiles.length && !requireRecord) {
    return { status: "SKIPPED", repository: target.repository, branch: target.branch, changedFiles, reason: "NO_UNCOMMITTED_SOURCE_CHANGES" };
  }
  const { record, content } = await readValidatedWorklog(target);
  const recordedFiles = recordedSourceFiles(content);
  const missingFiles = changedFiles.filter((path) => !recordedFiles.has(path));
  assert(!missingFiles.length, `worklog 변경 사항에 소스 파일 기록이 없습니다: ${missingFiles.join(", ")}`);
  if (requireRecord) return { ...record, changedFiles };
  return { status: "OK", repository: target.repository, branch: target.branch, changedFiles, path: record.path };
}

async function main(args) {
  const positional = [], repositories = [];
  let workspace;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith("--")) { positional.push(arg); continue; }
    assert(arg === "--workspace" || arg === "--repo", "지원하지 않는 옵션입니다");
    const value = args[++i];
    assert(value?.trim() && !value.startsWith("--"), "옵션 뒤에 경로가 필요합니다");
    if (arg === "--repo") repositories.push(value);
    else {
      assert(!workspace, "작업공간은 하나만 지정하세요");
      workspace = value;
    }
  }
  args = positional;
  const [command, repositoryPath = process.cwd(), argument] = args;
  assert(command === "metadata" || !repositories.length, "--repo는 metadata에만 사용할 수 있습니다");
  if (command === "metadata") {
    assert(args.length <= 3, "사용법: node scripts/worklog.mjs metadata [REPOSITORY] [SESSION_ROOT] [--workspace DIR] [--repo DIR ...]");
    const { collectWorklogs } = await import("./worklog-integration.mjs");
    const sourceRoot = argument ? resolve(argument) : undefined;
    console.log(JSON.stringify(await collectWorklogs(args[1] ?? workspace ?? (process.env.BLACKTOKKI_WORKSPACE || process.cwd()), sourceRoot, workspace, repositories)));
    return;
  }
  if (args.length > 3 || !["path", "validate", "check"].includes(command)) {
    throw new Error("사용법: node scripts/worklog.mjs <path|validate|check|metadata> [REPOSITORY] [BRANCH] [--workspace DIR]");
  }
  const result = command === "path" ? worklogTarget(repositoryPath, argument, workspace)
    : command === "validate" ? await validateWorklog(repositoryPath, argument, workspace)
      : await checkWorklogCoverage(repositoryPath, argument, workspace);
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  });
}
