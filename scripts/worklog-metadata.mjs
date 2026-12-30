/**
 * 로컬 세션 근거를 날짜별 숫자로 집계하고 브랜치별 Markdown YAML과 JSON을 함께 갱신합니다.
 * 원문 대화와 식별자는 저장하지 않으며, 입력 읽기 실패나 동시 수정 시 본문을 보존합니다.
 * @module worklog-metadata
 */
import { constants, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { open } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

import { worklogParts } from "./lib/project-data.mjs";
import { UNRESOLVED_BRANCH, bounds, checkout_candidates, checkout_history, database, day, jsonl, stable_checkout, valid_branch, worklogFilename } from "./lib/worklog-lib.mjs";

export * from "./lib/worklog-lib.mjs";

/**
 * 실행 구간의 합집합과 두 turn 이상 겹치는 시간을 한 번씩 계산합니다.
 * @param {Array<[number, number]>} intervals 시작·종료 epoch milliseconds
 * @returns {[number, number]} 전체 시간과 동시 작업 시간
 */
export function work_time_ms(intervals) {
  const events = new Map();
  for (const [start, end] of intervals) {
    events.set(start, (events.get(start) ?? 0) + 1);
    events.set(end, (events.get(end) ?? 0) - 1);
  }
  let total = 0, concurrent = 0, active = 0, previous = null;
  for (const [stamp, change] of [...events].sort((a, b) => a[0] - b[0])) {
    if (previous !== null) {
      if (active >= 1) total += stamp - previous;
      if (active >= 2) concurrent += stamp - previous;
    }
    active += change;
    previous = stamp;
  }
  return [total, concurrent];
}

/**
 * 확인된 구간에서 사용자 응답 대기를 제외합니다. 진행 중에는 마지막 실행 근거를 상한으로 사용합니다.
 * @param {number} start 시작 epoch milliseconds
 * @param {number|null} end 종료 epoch milliseconds
 * @param {Array<[number, number]>} pauses 확인된 대기 구간
 * @returns {Array<[number, number]>} 집계할 실행 구간
 */
export function active_intervals(start, end, pauses) {
  let result = end !== null && end >= start ? [[start, end]] : [];
  for (const [left, right] of pauses) {
    result = result.flatMap(([a, b]) => [[a, Math.min(left, b)], [Math.max(right, a), b]])
      .filter(([a, b]) => b > a);
  }
  return result;
}

/**
 * YAML frontmatter와 Markdown 본문을 구분하고 본문 내용은 해석하지 않습니다.
 * @param {string} content 원본 문서
 * @returns {[string, string]} frontmatter와 본문
 */
export function document_body(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/u);
  return match ? [match[1], content.slice(match[0].length).replace(/^[\r\n]+/u, "")] : ["", content];
}

function worklog_text(bytes) {
  try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new Error("worklog UTF-8 해독 실패: 원본 내용을 보존했습니다"); }
}

function with_metrics(content, lines) {
  const match = content.match(/^---(\r?\n)([\s\S]*?)\r?\n---(\r?\n)/u);
  if (!match) return `---\n${lines.join("\n")}\n---\n\n${content}`;
  const [, newline, frontmatter, closingNewline] = match;
  let removing = false, existing = "";
  for (const line of frontmatter.split(/(?<=\n)/u)) {
    const value = line.replace(/\r?\n$/u, "");
    if (/^worklog_metrics:[ \t]*$/u.test(value)) { removing = true; continue; }
    if (removing && (/^[ \t]/u.test(value) || value === "")) continue;
    removing = false;
    existing += line;
  }
  if (existing && !existing.endsWith("\n")) existing += newline;
  return `---${newline}${existing}${lines.join(newline)}${newline}---${closingNewline}${content.slice(match[0].length)}`;
}

// 압축·삭제로 재검증이 불가능한 경우 기존 블록을 그대로 유지한다.
function previous_metrics(content, today) {
  const [header] = document_body(content);
  const metrics = header.match(/^worklog_metrics:[ \t]*\r?\n((?:[ \t][^\r\n]*(?:\r?\n|$))*)/mu)?.[1] ?? "";
  const previous = new Map();
  if (!/^  dates:\r?$/mu.test(metrics)) return previous;
  for (const match of metrics.matchAll(/^    "(\d{4}-\d{2}-\d{2})":\r?\n((?:      [^\r\n]*(?:\r?\n|$))*)/gmu)) {
    if (match[1] >= today) continue;
    const lines = match[0].replace(/\r?\n$/u, "").split(/\r?\n/u);
    const fields = [...match[2].matchAll(/^      ([a-z_]+): (null|true|false|0|[1-9][0-9]*)[ \t]*\r?$/gmu)];
    const values = new Map(fields.map((field) => [field[1], JSON.parse(field[2])]));
    const numbers = ["sessions", "input_messages", "input_message_bytes", "total_work_time_ms", "concurrent_work_time_ms"];
    if (values.has("agent_questions")) numbers.push("agent_questions");
    if (fields.length !== lines.length - 1 || values.size !== fields.length
        || !numbers.every((name) => values.get(name) === null || Number.isSafeInteger(values.get(name)) && values.get(name) >= 0)
        || ![true, false, null].includes(values.get("data_completeness"))) continue;
    previous.set(match[1], { lines, values: Object.fromEntries(values) });
  }
  return previous;
}

function directory(path) {
  try {
    const stat = lstatSync(path);
    if (!stat.isSymbolicLink() && stat.isDirectory()) return;
  } catch (error) {
    const sanitized = new Error("worklog 상위 경로는 실제 디렉터리여야 합니다");
    sanitized.code = error.code;
    throw sanitized;
  }
  throw new Error("worklog 상위 경로는 실제 디렉터리여야 합니다");
}

function key(branch, date) { return `${branch}\0${date}`; }

/** 같은 세션의 중복·인접 실행을 먼저 합쳐 서로 다른 세션이 겹친 시간만 센다. */
export function sessionTimes(bySession) {
  const merged = [];
  for (const intervals of bySession.values()) {
    let last = null;
    for (const [start, end] of intervals.toSorted((a, b) => a[0] - b[0])) {
      if (last && start <= last[1]) last[1] = Math.max(last[1], end);
      else merged.push(last = [start, end]);
    }
  }
  return work_time_ms(merged);
}

/** 과거 확정치는 유지하고, 미완성 값은 기존 수치가 하나도 줄지 않고 근거가 늘 때만 교체한다. */
export function improves(previous, next) {
  if (!previous) return true;
  if (previous.data_completeness === true || next.data_completeness === null) return false;
  let better = next.data_completeness === true;
  for (const name of ["sessions", "input_messages", "input_message_bytes", "file_attachments", "agent_questions", "total_work_time_ms", "concurrent_work_time_ms"]) {
    const before = previous[name], after = next[name] ?? (name === "file_attachments" ? 0 : null);
    if (Number.isSafeInteger(before) && (after === null || after < before)) return false;
    if (after !== null && (before === null || after > (before ?? 0))) better = true;
  }
  return better;
}

/**
 * @param {object|undefined} saved 같은 범위에서 저장한 과거 지표
 * @param {object} observed 새로 관측하거나 다른 파일에서 복구한 지표
 * @param {boolean} [failed] 원천 자료 읽기 오류 여부
 * @returns {object} 갱신 가능한 지표 또는 기존 수치를 유지하고 누락된 질문 수만 보완한 지표
 */
export function selectMetrics(saved, observed, failed = false) {
  if (!saved) return observed;
  if (failed) return saved;
  if (improves(saved, observed)) return observed;
  if (saved.agent_questions != null) return saved;
  let count = observed.agent_questions ?? null;
  // 과거보다 세션이나 입력이 줄어 질문이 사라졌을 가능성이 있으면 0으로 확정하지 않는다.
  if (count === 0 && (observed.sessions < saved.sessions || observed.input_messages < saved.input_messages)) count = null;
  return count === saved.agent_questions ? saved : { ...saved, agent_questions: count };
}

/**
 * @param {object|undefined} saved 저장된 날짜별 지표
 * @returns {boolean} 날짜가 미확정이거나 질문 수가 없어 원천 자료를 다시 읽어야 하는지 여부
 */
export function needsEvidence(saved) {
  return saved?.data_completeness !== true || saved.agent_questions == null;
}

/**
 * @param {object} values 검증한 날짜별 지표
 * @returns {object} 입력량 바로 뒤로 질문 수만 옮긴 지표. 순서가 같으면 원본을 반환한다.
 */
export function orderMetrics(values) {
  const keys = Object.keys(values);
  const index = keys.indexOf("agent_questions");
  if (index < 0 || index === keys.indexOf("input_message_bytes") + 1) return values;
  keys.splice(index, 1);
  keys.splice(keys.indexOf("input_message_bytes") + 1, 0, "agent_questions");
  return Object.fromEntries(keys.map((key) => [key, values[key]]));
}

// Windows에서는 같은 실제 폴더의 갱신자끼리 이름 있는 파이프 하나를 선점한다.
// 연결이나 자료 전송 없이 소유권만 사용하며 프로세스가 끝나면 OS가 회수한다.
async function withWindowsLock(central, action) {
  const id = createHash("sha256").update(realpathSync(central).toLowerCase()).digest("hex");
  const deadline = Date.now() + 300_000;
  for (;;) {
    const server = createServer((socket) => socket.destroy());
    try {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen({ path: "\\\\.\\pipe\\blacktokki-worklog-" + id, exclusive: true }, resolve);
      });
    } catch (error) {
      if (error.code !== "EADDRINUSE") throw error;
      if (Date.now() >= deadline) throw new Error("worklog 갱신 잠금을 얻지 못했습니다. 원본을 보존했습니다");
      await delay(50);
      continue;
    }
    try { return await action(); }
    finally { await new Promise((resolve) => server.close(resolve)); }
  }
}

/**
 * 중앙 디렉터리별 OS 잠금을 건 뒤 읽기부터 쓰기까지 직렬화한다.
 * 획득 실패 시 쓰지 않으며 예외·프로세스 종료 시 기술자와 함께 잠금이 해제된다.
 */
export async function withWorklogLock(central, action) {
  if (process.platform === "win32") return withWindowsLock(central, action);
  const dir = await open(central, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const mac = process.platform === "darwin";
    const status = await new Promise((resolve, reject) => {
      const lock = spawn(mac ? "/usr/bin/lockf" : "/usr/bin/flock", [mac ? "-t" : "-w", "300", "3"],
        { stdio: ["ignore", "ignore", "ignore", dir.fd] });
      lock.once("error", reject);
      lock.once("close", resolve);
    });
    if (status !== 0) throw new Error("worklog 갱신 잠금을 얻지 못했습니다. 원본을 보존했습니다");
    return await action();
  } finally { await dir.close(); }
}

/**
 * 오늘·미기록·미완성 날짜의 세션·입력·실행 구간을 집계하고 확정치·본문·다른 frontmatter를 보존합니다.
 * @param {string} repository 대상 Git 원본의 절대 경로
 * @param {string} source_root 세션 JSONL과 읽기 전용 SQLite가 있는 경로
 * @param {string} worklogs 작업공간의 기록 루트 또는 저장소별 기록 폴더
 * @param {object} [options={}] 집계 기준일과 저장 직전 검증 콜백
 * @returns {Promise<object>} 파일·날짜·완전성·읽기 오류 개수
 * @throws {Error} 경로 경계, 입력 해독 또는 집계 중 동시 수정이 확인된 경우
 */
export async function collect(repository, source_root, worklogs, options = {}) {
  source_root = resolve(source_root ?? join(homedir(), ".codex"));
  worklogs = resolve(worklogs);
  // 링크를 풀기 전에 호출한 작업공간을 결정해야 통합 JSON이 원본 쪽으로 이동하지 않는다.
  const suffix = sep + join(...worklogParts);
  const central = worklogs.endsWith(suffix) ? worklogs : dirname(worklogs);
  if (!central.endsWith(suffix)) throw new Error("작업공간의 data/worklogs 경로를 지정하세요");
  directory(dirname(worklogs));
  if (!lstatSync(worklogs, { throwIfNoEntry: false })) return { files: 0, dates: 0 };
  const workspace = resolve(central, ...worklogParts.map(() => ".."));
  if (central !== worklogs) {
    const { worklogDirectory } = await import("./worklog.mjs");
    const expected = worklogDirectory(repository, workspace);
    if (basename(worklogs) !== basename(expected) || realpathSync(worklogs) !== expected) {
      throw new Error("작업공간과 저장소별 기록 경로가 일치하지 않습니다");
    }
  }
  const { collectWorklogs } = await import("./worklog-integration.mjs");
  return collectWorklogs(repository, source_root, workspace, [], options);
}

/**
 * @param {string} worklogs 저장소 한 곳의 기록 폴더
 * @param {string} today 서울 기준 오늘
 * @returns {Map<string,object>} 브랜치별 본문, 원본 바이트와 과거 지표
 * @throws {Error} 파일명, 제목 또는 파일 유형을 검증할 수 없는 경우
 */
export function readDocuments(worklogs, today) {
  const documents = new Map();
  for (const name of readdirSync(worklogs).filter((item) => item.endsWith(".md")).sort()) {
    const path = join(worklogs, name), stat = lstatSync(path);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error("worklog 경로는 실제 파일이어야 합니다");
    const bytes = readFileSync(path), content = worklog_text(bytes), [, body] = document_body(content);
    const branch = body.match(/^# Worklog: (.+)\r?\n/u);
    const dates = [...new Set([...body.matchAll(/^## (\d{4}-\d{2}-\d{2}) /gmu)].map((match) => match[1]))].sort();
    if (!branch || !dates.length) throw new Error("worklog H1과 날짜별 항목이 필요합니다");
    if (!valid_branch(branch[1]) || worklogFilename(branch[1]) !== name || documents.has(branch[1])) {
      throw new Error("worklog 파일명과 브랜치가 일치해야 합니다");
    }
    documents.set(branch[1], { path, bytes, content, dates, previous: previous_metrics(content, today) });
  }
  return documents;
}

/**
 * @param {object} scope 원본 저장소와 검증된 브랜치별 문서
 * @param {string} [sourceRoot] 읽기 전용 세션 자료 위치
 * @param {object[]} updates 잠금 안에서 함께 저장할 변경 목록
 * @returns {Promise<object>} 날짜별 집계 근거와 진단 결과
 * @throws {Error} 원천 파일 또는 날짜를 해석할 수 없는 경우
 */
export async function collectBranches(scope, sourceRoot, updates) {
  const { repository, worklogs, documents } = scope;
  const source_root = resolve(sourceRoot ?? join(homedir(), ".codex"));
  const allDates = [...new Set([...documents.values()].flatMap((document) => document.dates))].sort();
  const hasUpdates = scope.readEvidence || [...documents.values()].some((document) => document.dates.some((date) => needsEvidence(document.previous.get(date)?.values)));
  const lower = bounds(allDates[0])[0], upper = bounds(allDates.at(-1))[1];
  const sessions = new Map(), diagnostics = { invalid_items: 0, database_errors: 0, jsonl_errors: 0 };
  const worklogNames = new Map([...documents].map(([branch, document]) => [document.path.split(/[\\/]/u).at(-1), branch]));
  if (hasUpdates) {
    await database(source_root, repository, lower, upper, sessions, diagnostics, worklogNames, worklogs);
    await jsonl(source_root, repository, lower, upper, sessions, diagnostics, worklogNames, worklogs);
  }
  const histories = new Map(), cells = new Map();
  const unknownDates = new Set(), unknownCells = new Set(), seenTurns = new Set(), seenMessages = new Set();
  function cellFor(branch, date) {
    const id = key(branch, date);
    if (!cells.has(id)) cells.set(id, { sessions: new Set(), messages: new Map(), questions: new Set(), bySession: new Map(), time_observed: false, partial: false });
    return cells.get(id);
  }
  for (const [sid, session] of sessions) {
    if (!session.scoped) continue;
    for (const [id, { turn, stamp }] of session.questions) turn.questions.set(JSON.stringify([sid, id]), stamp);
    const turns = [...session.turns.values()].sort((a, b) => (a.start || 0) - (b.start || 0));
    const observations = new Set(turns.flatMap((turn) => [...turn.observations.map(([, branch]) => branch), ...turn.targets]));
    let active = session.origin_related;
    let current = session.branch || (active && observations.size === 1 && !turns.some((turn) => turn.switched) ? [...observations][0] : null);
    for (const turn of turns) {
      const { start } = turn;
      const end = turn.end ?? (turn.lastActivity > start ? turn.lastActivity : null);
      if (start === null || start >= upper || (end || start) < lower || seenTurns.has(turn.id)) continue;
      seenTurns.add(turn.id);
      const observationsByTime = [...new Map(turn.observations.map(([stamp, branch]) => [JSON.stringify([stamp, branch]), [stamp, branch]])).values()]
        .sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
      const branches = observationsByTime.map(([, branch]) => branch), targets = turn.targets;
      let checkout = null, checkoutBranches = new Set();
      if (turn.worktrees.size === 1) {
        const worktree = [...turn.worktrees][0];
        if (!histories.has(worktree)) histories.set(worktree, checkout_history(worktree));
        checkout = stable_checkout(histories.get(worktree), start, end);
        checkoutBranches = checkout_candidates(histories.get(worktree), start, end);
      }
      if (turn.foreign_worktree && !turn.worktrees.size && !branches.length && !targets.size) {
        active = false; current = null; continue;
      }
      active ||= turn.scoped;
      if (!active || !session.origin_related && !turn.scoped) continue;
      let selected = branches.length ? branches.at(-1) : current;
      if (!branches.length || selected === UNRESOLVED_BRANCH) selected = targets.size === 1 ? [...targets][0] : checkout || selected;
      if (branches.length) current = selected;
      const messages = ["database", "item", "response", "legacy"].map((kind) => turn.messages.get(kind) ?? []).find((items) => items.length) ?? [];
      const affected = new Set(messages.map(([, stamp]) => day(stamp || start)));
      for (const stamp of turn.questions.values()) affected.add(day(stamp ?? start));
      affected.add(day(start));
      if (end !== null && end > start) {
        for (let cursor = Math.max(start, lower); cursor < Math.min(end, upper); cursor = Math.min(end, bounds(day(cursor))[1])) affected.add(day(cursor));
      }
      const ambiguous = new Set(branches).size > 1 || !branches.length && targets.size > 1 || checkoutBranches.size > 1;
      if (!documents.has(selected) || ambiguous) {
        if (selected === null || selected === UNRESOLVED_BRANCH || ambiguous) {
          if (!turn.scoped && !session.origin_native && !branches.length && !targets.size) continue;
          const candidates = new Set([...branches, ...targets]);
          if (checkoutBranches.size) {
            candidates.delete(UNRESOLVED_BRANCH);
            for (const branch of checkoutBranches) candidates.add(branch);
          }
          if ((ambiguous || checkoutBranches.size) && candidates.size && [...candidates].every(valid_branch)) {
            for (const branch of candidates) for (const date of affected) unknownCells.add(key(branch, date));
          } else {
            for (const date of affected) unknownDates.add(date);
          }
        }
        continue;
      }
      for (const date of affected) {
        if (!documents.get(selected).dates.includes(date)) continue;
        const cell = cellFor(selected, date), [a, b] = bounds(date);
        cell.sessions.add(sid);
        for (const [id, stamp] of turn.questions) {
          if (day(stamp ?? start) === date) cell.questions.add(id);
        }
        cell.partial ||= turn.end === null || end < start || turn.uncertain || messages.some(([, , metrics]) => !metrics.known);
        cell.time_observed ||= end !== null && end >= start;
        if (!cell.bySession.has(sid)) cell.bySession.set(sid, []);
        const intervals = cell.bySession.get(sid);
        for (const [left, right] of active_intervals(start, end, turn.pauses)) {
          if (Math.min(right, b) > Math.max(left, a)) intervals.push([Math.max(left, a), Math.min(right, b)]);
        }
      }
      for (const [position, [mid, stamp, metrics]] of messages.entries()) {
        const date = day(stamp || start);
        if (!documents.get(selected).dates.includes(date)) continue;
        const messageKey = mid ? JSON.stringify(["id", mid.replace(/^msg_/u, "")]) : JSON.stringify(["turn", turn.id, position]);
        if (seenMessages.has(messageKey)) continue;
        seenMessages.add(messageKey);
        const cell = cellFor(selected, date);
        cell.messages.set(mid ? messageKey : JSON.stringify(["turn", sid, turn.id, position]), metrics);
      }
    }
  }
  const counts = {};
  for (const [branch, document] of documents) {
    const lines = ["worklog_metrics:", "  timezone: Asia/Seoul", "  dates:"];
    for (const date of document.dates) {
      const previous = document.previous.get(date);
      const cell = cellFor(branch, date), available = Boolean(cell.sessions.size);
      const completeness = available ? !(cell.partial || unknownDates.has(date) || unknownCells.has(key(branch, date)) || Object.values(diagnostics).some(Boolean)) : null;
      const messages = [...cell.messages.values()];
      const values = {
        sessions: available ? cell.sessions.size : null,
        input_messages: available ? messages.length : null,
        input_message_bytes: available && messages.every((message) => message.bytes !== null) ? messages.reduce((sum, message) => sum + message.bytes, 0) : null,
        agent_questions: available ? cell.questions.size : null,
      };
      const files = messages.reduce((sum, message) => sum + message.file_attachments, 0);
      if (files) values.file_attachments = files;
      const [total, concurrent] = cell.time_observed ? sessionTimes(cell.bySession) : [null, null];
      Object.assign(values, { total_work_time_ms: total, concurrent_work_time_ms: concurrent, data_completeness: completeness });
      cell.observed = values;
      cell.selected = orderMetrics(selectMetrics(previous?.values, values, Object.values(diagnostics).some(Boolean)));
      const status = JSON.stringify(cell.selected.data_completeness);
      counts[status] = (counts[status] ?? 0) + 1;
      if (previous?.lines && previous.values === cell.selected) lines.push(...previous.lines);
      else lines.push(`    "${date}":`, ...Object.entries(cell.selected).map(([name, value]) => `      ${name}: ${JSON.stringify(value)}`));
    }
    if (document.dates.every((date) => {
      const saved = document.previous.get(date);
      return saved?.lines && saved.values === cells.get(key(branch, date)).selected;
    })) continue;
    const after = with_metrics(document.content, lines);
    if (after !== document.content) updates.push({ path: document.path, before: document.bytes, after });
  }
  return { documents, cells, diagnostics, data_completeness: counts };
}

async function main(args) {
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!["--repository", "--worklogs", "--session-root"].includes(args[i]) || !args[i + 1]) throw new Error("사용법: node worklog-metadata.mjs --repository REPOSITORY --worklogs WORKLOGS [--session-root SESSION_ROOT]");
    options[args[i]] = args[i + 1];
  }
  if (!options["--repository"] || !options["--worklogs"]) throw new Error("대상 저장소와 중앙 worklog 경로가 필요합니다");
  const result = await collect(realpathSync(resolve(options["--repository"])), realpathSync(resolve(options["--session-root"] ?? join(homedir(), ".codex"))), resolve(options["--worklogs"]));
  console.log(JSON.stringify(result));
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
