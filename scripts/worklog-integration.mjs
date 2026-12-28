/**
 * 저장소별 Markdown 집계와 동일 파일명의 선택적 통합 JSON을 갱신합니다.
 * 원천 식별자·구간은 메모리에서만 대조하며 숫자 집계를 다시 합산하지 않습니다.
 * @module worklog-integration
 */
import { constants, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, sep } from "node:path";

import { resolveRepositoryIdentity } from "./lib/repositories.mjs";
import { bounds, day, withPreviousWorkspace, worklogRepository } from "./lib/worklog-lib.mjs";
import { collect, improves, sessionTimes, withWorklogLock } from "./worklog-metadata.mjs";

const numbers = ["sessions", "input_messages", "input_message_bytes", "total_work_time_ms", "concurrent_work_time_ms"];
// 이전 통합 JSON의 text_attachments는 기존 날짜를 보존하기 위한 읽기 검증에서만 허용한다.
const storedAttachments = ["file_attachments", "text_attachments"];

function directory(path, optional = false) {
  try {
    const stat = lstatSync(path);
    if (stat.isDirectory() && !stat.isSymbolicLink() && realpathSync(path) === path) return true;
  } catch (error) { if (optional && error.code === "ENOENT") return false; throw error; }
  throw new Error("worklog 상위 경로는 실제 디렉터리여야 합니다");
}

// 옛 공통 상위 폴더가 사라진 경우에도 이름 일치만으로 임의 경로를 원본에 귀속하지 않는다.
// 두 저장소의 Git 등록부와 이동된 linked worktree의 역참조가 모두 일치할 때만 허용한다.
function movedWorkspace(to, repositories) {
  const candidates = new Map();
  function pointer(path) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    return stat?.isFile() && stat.size < 4096 && realpathSync(path) === path ? readFileSync(path, "utf8").trim() : "";
  }
  for (const name of repositories) {
    const admin = join(to, name, ".git", "worktrees");
    if (!lstatSync(admin, { throwIfNoEntry: false })?.isDirectory() || realpathSync(admin) !== admin) continue;
    for (const entry of readdirSync(admin, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const gitdir = pointer(join(admin, entry.name, "gitdir"));
      if (!isAbsolute(gitdir) || basename(gitdir) !== ".git") continue;
      const from = dirname(dirname(gitdir)), linked = basename(dirname(gitdir));
      if (dirname(from) !== to || join(from, linked, ".git") !== gitdir || lstatSync(from, { throwIfNoEntry: false })) continue;
      if (!candidates.has(from)) candidates.set(from, { origins: new Set(), confirmed: false });
      const candidate = candidates.get(from);
      candidate.origins.add(name);
      const reverse = join(from, name, ".git", "worktrees", entry.name);
      candidate.confirmed ||= pointer(join(to, linked, ".git")) === "gitdir: " + reverse;
    }
  }
  const matches = [...candidates].filter(([, item]) => item.confirmed && item.origins.size >= 2);
  if (matches.length !== 1) return null;
  const [from, item] = matches[0];
  return { from, to, roots: [...item.origins].map((name) => sep + name) };
}

function validValues(value) {
  return value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).every((name) => [...numbers, ...storedAttachments, "data_completeness"].includes(name))
    && numbers.every((name) => value[name] === null || Number.isSafeInteger(value[name]) && value[name] >= 0)
    && storedAttachments.every((name) => !Object.hasOwn(value, name) || Number.isSafeInteger(value[name]) && value[name] >= 0)
    && [true, false, null].includes(value.data_completeness)
    && (value.total_work_time_ms === null || value.concurrent_work_time_ms === null || value.concurrent_work_time_ms <= value.total_work_time_ms);
}

function validDailyTime(value) {
  return value && typeof value === "object"
    && Object.keys(value).every((name) => ["task_count", "total_work_time_ms", "concurrent_work_time_ms", "data_completeness"].includes(name))
    && Number.isSafeInteger(value.task_count) && value.task_count >= 2
    && Number.isSafeInteger(value.total_work_time_ms) && value.total_work_time_ms <= 86400000
    && Number.isSafeInteger(value.concurrent_work_time_ms) && value.concurrent_work_time_ms >= 0
    && value.concurrent_work_time_ms <= value.total_work_time_ms && typeof value.data_completeness === "boolean";
}

function readMetric(path, valid = validValues) {
  let before;
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("통합 지표 경로는 실제 파일이어야 합니다");
    before = readFileSync(path);
  } catch (error) { if (error.code === "ENOENT") return { before: null, dates: {} }; throw error; }
  let value;
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(before)); }
  catch { throw new Error("통합 지표 JSON을 읽을 수 없습니다. 원본을 보존했습니다"); }
  const metrics = value?.worklog_metrics;
  if (Object.keys(value ?? {}).join() !== "worklog_metrics" || !metrics || Object.keys(metrics).sort().join() !== "dates,timezone"
      || metrics.timezone !== "Asia/Seoul" || !metrics.dates || typeof metrics.dates !== "object" || Array.isArray(metrics.dates)) {
    throw new Error("통합 지표 구조가 올바르지 않습니다. 원본을 보존했습니다");
  }
  for (const [date, values] of Object.entries(metrics.dates)) {
    bounds(date);
    if (!valid(values)) throw new Error("통합 지표 값이 올바르지 않습니다. 원본을 보존했습니다");
  }
  return { before, dates: metrics.dates };
}

function addIntervals(target, source) {
  for (const [id, intervals] of source) {
    if (!target.has(id)) target.set(id, []);
    target.get(id).push(...intervals);
  }
}

function differs(saved, observed) {
  return [...numbers, "file_attachments"].some((name) =>
    Number.isSafeInteger(saved[name]) && saved[name] !== (observed[name] ?? (name === "file_attachments" ? 0 : null)));
}

function integrate(members, date, daily) {
  const sessions = new Set(), messages = new Map(), bySession = new Map();
  let partial = false, observed = false;
  for (const { evidence, document, branch } of members) {
    if (!document.dates.includes(date)) continue;
    const cell = evidence.cells.get(`${branch}\0${date}`);
    if (!cell?.sessions.size) { partial = true; continue; }
    partial ||= !cell.observed.data_completeness || differs(cell.selected, cell.observed);
    observed ||= cell.time_observed;
    for (const id of cell.sessions) sessions.add(id);
    for (const [id, value] of cell.messageEvidence) {
      const previous = messages.get(id);
      if (previous && JSON.stringify(previous) !== JSON.stringify(value)) partial = true;
      if (!previous || previous.bytes === null && value.bytes !== null) messages.set(id, value);
    }
    addIntervals(bySession, cell.bySession);
  }
  const available = sessions.size > 0, values = [...messages.values()];
  const [total, concurrent] = observed ? sessionTimes(bySession) : [null, null];
  if (daily) {
    daily.partial ||= partial || !observed;
    daily.observed ||= observed;
    addIntervals(daily.bySession, bySession);
  }
  const result = {
    sessions: available ? sessions.size : null,
    input_messages: available ? values.length : null,
    input_message_bytes: available && values.every((value) => value.bytes !== null) ? values.reduce((sum, value) => sum + value.bytes, 0) : null,
  };
  const files = values.reduce((sum, value) => sum + value.file_attachments, 0);
  if (files) result.file_attachments = files;
  Object.assign(result, { total_work_time_ms: total, concurrent_work_time_ms: concurrent, data_completeness: available ? !partial : null });
  if (!validValues(result)) throw new Error("통합 지표가 안전한 숫자 범위를 벗어났습니다");
  return result;
}

function stageMetric(updates, target, dates) {
  const after = JSON.stringify({ worklog_metrics: { timezone: "Asia/Seoul", dates: Object.fromEntries(Object.entries(dates).sort(([a], [b]) => a.localeCompare(b))) } }, null, 2) + "\n";
  if (target.before === null || after !== target.before.toString("utf8")) updates.push({ path: target.path, before: target.before, after });
}

function unchanged(update) {
  directory(dirname(update.path));
  try {
    const stat = lstatSync(update.path);
    if (update.before !== null && stat.isFile() && !stat.isSymbolicLink() && readFileSync(update.path).equals(update.before)) return;
  } catch (error) { if (error.code === "ENOENT" && update.before === null) return; throw error; }
  throw new Error("worklog 또는 통합 지표가 갱신 중 변경되었습니다. 원본을 보존했습니다");
}

/**
 * 모든 대상의 원천을 먼저 읽고 MD 집계·공통 파일명 통합 JSON을 준비한 뒤 갱신합니다.
 * 미완성 과거 지표를 재검증하고 여러 작업이 있는 날의 전체 시간을 별도로 계산합니다.
 * @param {string} repositoryPath Git 원본 또는 linked worktree
 * @param {string|undefined} sourceRoot 읽기 전용 JSONL·SQLite 자료 루트
 * @param {string} central worklogDirectory가 검증한 중앙 docs/worklogs 경로
 * @returns {Promise<object>} MD 처리 개수·날짜·완전성, 통합 파일 개수와 읽기 오류
 * @throws {Error} 원본 경계·입력·JSON 구조·동시 수정 오류
 */
export async function collectWorklogs(repositoryPath, sourceRoot, central) {
  const identity = resolveRepositoryIdentity(repositoryPath);
  if (!directory(dirname(central), true) || !directory(central, true)) return { files: 0, dates: 0, integrated_files: 0 };
  const workspace = dirname(identity.originalRoot);
  return withWorklogLock(central, () => {
    // 실제 기록이 있는 원본만 조회한다. 원본이 사라졌다면 불완전한 합계로 덮어쓰지 않는다.
    const categories = [], repositories = new Set();
    for (const entry of readdirSync(central, { withFileTypes: true })) {
      const name = entry.name;
      if (name === "_metric" || entry.isFile()) continue;
      const worklogs = join(central, name);
      directory(worklogs);
      const files = readdirSync(worklogs).filter((file) => file.endsWith(".md"));
      if (!files.length) continue;
      const repository = worklogRepository(name);
      const candidate = join(workspace, repository);
      if (!repositories.has(repository)) {
        const original = resolveRepositoryIdentity(candidate);
        if (original.name !== repository || original.originalRoot !== candidate) {
          throw new Error("작업 기록의 원본 저장소가 다릅니다");
        }
        repositories.add(repository);
      }
      categories.push({ name, repository: candidate, worklogs, files });
    }
    return withPreviousWorkspace(movedWorkspace(workspace, repositories),
      () => collectLocked(sourceRoot, central, categories));
  });
}

async function collectLocked(sourceRoot, central, categories) {
  const metricDirectory = join(central, "_metric"), metricExists = directory(metricDirectory, true);
  // ADR-2607: 브랜치 파일명과 충돌하지 않는 하위 경로에 날짜별 전체 시간만 보관한다.
  const dailyDirectory = join(metricDirectory, "daily"), dailyExists = directory(dailyDirectory, true);
  const dailyPath = join(dailyDirectory, "time.json");
  const dailyTarget = { path: dailyPath, ...readMetric(dailyPath, validDailyTime) };
  const scopes = [], groups = new Map(), updates = [], today = day(Date.now());
  for (const { name, repository, worklogs, files } of categories) {
    const scope = { name, repository, worklogs, files: new Map() };
    scopes.push(scope);
    for (const file of files) {
      const path = join(worklogs, file), stat = lstatSync(path);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("worklog 경로는 실제 파일이어야 합니다");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path));
      scope.files.set(file, [...text.matchAll(/^## (\d{4}-\d{2}-\d{2}) /gmu)].map((match) => match[1]));
      if (!groups.has(file)) groups.set(file, []);
      groups.get(file).push(scope);
    }
  }
  const targets = new Map(), days = new Map();
  for (const [file, members] of groups) {
    const path = join(metricDirectory, file.replace(/\.md$/u, ".json"));
    const shared = members.length > 1 || existsSync(path);
    const previous = shared ? readMetric(path) : { dates: {} };
    const datesInLogs = new Set(members.flatMap((scope) => scope.files.get(file)));
    for (const date of datesInLogs) {
      if (!days.has(date)) days.set(date, { count: 0, partial: false, observed: false, bySession: new Map() });
      days.get(date).count++;
    }
    targets.set(file, { path, ...previous, shared, datesInLogs, members: [] });
  }
  for (const [date, daily] of days) {
    const old = dailyTarget.dates[date];
    if (daily.count < 2 || (date < today && old?.data_completeness && old.task_count === daily.count)) days.delete(date);
  }
  const summary = { files: 0, dates: 0, data_completeness: {}, diagnostics: { invalid_items: 0, database_errors: 0, jsonl_errors: 0 }, integrated_files: 0 };
  for (const scope of scopes) {
    const result = await collect(scope.repository, sourceRoot, scope.worklogs, {
      scope: scope.name, updates, today,
      readEvidence: [...scope.files].some(([file, dates]) => {
        const target = targets.get(file);
        return dates.some((date) => days.has(date) || target.shared && (date >= today || !target.dates[date]?.data_completeness));
      }),
      capture(evidence) {
        for (const [branch, document] of evidence.documents) {
          const file = document.path.slice(scope.worklogs.length + 1), target = targets.get(file);
          if (target) target.members.push({ evidence, document, branch });
        }
      },
    });
    summary.files += result.files;
    summary.dates += result.dates;
    for (const [name, count] of Object.entries(result.data_completeness ?? {})) summary.data_completeness[name] = (summary.data_completeness[name] ?? 0) + count;
    for (const [name, count] of Object.entries(result.diagnostics ?? {})) summary.diagnostics[name] += count;
  }
  for (const target of targets.values()) {
    if (new Set(target.members.map((member) => member.branch)).size !== 1) throw new Error("같은 파일명에 서로 다른 브랜치가 있습니다");
    const dates = { ...target.dates };
    const readError = target.members.some(({ evidence }) => Object.values(evidence.diagnostics).some(Boolean));
    for (const date of target.datesInLogs) {
      const daily = days.get(date), prior = dates[date];
      if (!daily && (!target.shared || date < today && prior?.data_completeness)) continue;
      const candidate = integrate(target.members, date, daily);
      if (!target.shared) continue;
      if (date >= today || !prior || !readError && improves(prior, candidate)) dates[date] = candidate;
      if (daily && differs(dates[date], candidate)) daily.partial = true;
    }
    if (target.shared) {
      summary.integrated_files++;
      stageMetric(updates, target, dates);
    }
  }
  const overall = { ...dailyTarget.dates };
  for (const [date, daily] of days) {
    if (!daily.observed) continue;
    const [total, concurrent] = sessionTimes(daily.bySession);
    const value = { task_count: daily.count, total_work_time_ms: total, concurrent_work_time_ms: concurrent, data_completeness: !daily.partial };
    if (!validDailyTime(value)) throw new Error("전체 작업 시간의 날짜별 범위가 올바르지 않습니다");
    const old = overall[date];
    if (date >= today || !old || !Object.values(summary.diagnostics).some(Boolean)
        && improves(old.task_count === daily.count ? old : { ...old, data_completeness: false }, value)) overall[date] = value;
  }
  const hasOverall = Object.keys(overall).length > 0;
  if (hasOverall) stageMetric(updates, dailyTarget, overall);
  if ((summary.integrated_files || hasOverall) && !metricExists) mkdirSync(metricDirectory);
  if (hasOverall && !dailyExists) mkdirSync(dailyDirectory);
  for (const update of updates) unchanged(update);
  for (const update of updates) {
    unchanged(update);
    writeFileSync(update.path, update.after, { flag: constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW | (update.before === null ? constants.O_EXCL : 0) });
  }
  return summary;
}
