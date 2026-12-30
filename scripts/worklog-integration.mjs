/**
 * 작업공간의 저장소별 YAML과 브랜치별 통합 JSON을 관련 기록 루트의 잠금 안에서 갱신합니다.
 * @module worklog-integration
 */
import { constants, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import { metricFilename, metricFolder, outsideGitTree, unprotectedDataPaths } from "./lib/project-data.mjs";
import { resolveRepositoryIdentity } from "./lib/repositories.mjs";
import { bounds, day } from "./lib/worklog-lib.mjs";
import { worklogDirectory, workspaceWorklogs } from "./worklog.mjs";
import { collectBranches, needsEvidence, orderMetrics, readDocuments, selectMetrics, sessionTimes, withWorklogLock } from "./worklog-metadata.mjs";

function directory(path, optional = false) {
  try {
    const stat = lstatSync(path);
    if (stat.isDirectory() && !stat.isSymbolicLink() && realpathSync(path) === path) return true;
  } catch (error) { if (optional && error.code === "ENOENT") return false; throw error; }
  throw new Error("worklog 상위 경로는 실제 디렉터리여야 합니다");
}

function validDailyTime(value) {
  return value && typeof value === "object"
    && Object.keys(value).every((name) => ["task_count", "total_work_time_ms", "concurrent_work_time_ms", "data_completeness"].includes(name))
    && Number.isSafeInteger(value.task_count) && value.task_count >= 2
    && Number.isSafeInteger(value.total_work_time_ms) && value.total_work_time_ms <= 86400000
    && Number.isSafeInteger(value.concurrent_work_time_ms) && value.concurrent_work_time_ms >= 0
    && value.concurrent_work_time_ms <= value.total_work_time_ms && typeof value.data_completeness === "boolean";
}

function validBranchMetrics(values) {
  const required = ["sessions", "input_messages", "input_message_bytes", "total_work_time_ms", "concurrent_work_time_ms"];
  const fields = [...required, "file_attachments", "text_attachments", "agent_questions"];
  if (!values || !required.every((key) => Object.hasOwn(values, key))) return false;
  const { total_work_time_ms: total, concurrent_work_time_ms: concurrent } = values;
  return [null, true, false].includes(values.data_completeness)
    && (total === null ? concurrent === null : total <= 86400000 && (concurrent === null || concurrent <= total))
    && Object.entries(values).every(([key, value]) => key === "data_completeness"
      || fields.includes(key) && (value === null || Number.isSafeInteger(value) && value >= 0));
}

function validateDates(dates, validate, label) {
  if (!dates || typeof dates !== "object" || Array.isArray(dates)) throw new Error("브랜치 지표의 날짜 구조가 올바르지 않습니다");
  for (const [date, value] of Object.entries(dates)) {
    bounds(date);
    if (!validate(value)) throw new Error(`${label} 값이 올바르지 않습니다. 원본을 보존했습니다`);
  }
}

function readMetric(path) {
  let before;
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error("브랜치 지표 경로는 실제 파일이어야 합니다");
    before = readFileSync(path);
  } catch (error) { if (error.code === "ENOENT") return { before: null, dates: {}, repositories: {}, totals: {} }; throw error; }
  let value;
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(before)); }
  catch { throw new Error("브랜치 지표 JSON을 읽을 수 없습니다. 원본을 보존했습니다"); }
  const metrics = value?.worklog_metrics;
  if (Object.keys(value ?? {}).join() !== "worklog_metrics" || metrics?.timezone !== "Asia/Seoul"
      || Object.keys(metrics).some((name) => !["timezone", "dates", "repositories", "workspace_totals", "repository_time"].includes(name))) {
    throw new Error("브랜치 지표 JSON 구조가 올바르지 않습니다. 원본을 보존했습니다");
  }
  const { dates, repositories = {}, workspace_totals: totals = {}, repository_time: legacy = {} } = metrics;
  validateDates(dates, validBranchMetrics, "브랜치 지표");
  validateDates(repositories, (names) => Array.isArray(names) && names.length > 0
    && names.every((name) => typeof name === "string" && name && basename(name) === name), "저장소 범위");
  validateDates(legacy, validDailyTime, "일별 시간");
  validateDates(totals, (item) => {
    if (!Number.isSafeInteger(item?.task_count) || item.task_count < 2) return false;
    const { task_count, ...values } = item;
    return validBranchMetrics(values);
  }, "작업공간 지표");
  return { before, dates, repositories, totals, legacy };
}

function addIntervals(target, source) {
  for (const [id, intervals] of source) {
    if (!target.has(id)) target.set(id, []);
    target.get(id).push(...intervals);
  }
}

function differs(saved, observed) {
  return ["sessions", "input_messages", "input_message_bytes", "total_work_time_ms", "concurrent_work_time_ms", "file_attachments", "agent_questions"].some((name) =>
    Number.isSafeInteger(saved[name]) && saved[name] !== (observed[name] ?? (name === "file_attachments" ? 0 : null)));
}

function integrate(members, date) {
  const sessions = new Set(), messages = new Map(), questions = new Set(), bySession = new Map();
  let partial = false, observed = false;
  for (const { scope, branch } of members) {
    const cell = scope.cells.get(`${branch}\0${date}`);
    if (!cell?.sessions.size) { partial = true; continue; }
    partial ||= !cell.observed.data_completeness || differs(cell.selected, cell.observed);
    observed ||= cell.time_observed;
    for (const id of cell.sessions) sessions.add(id);
    for (const id of cell.questions) questions.add(id);
    for (const [id, value] of cell.messages) {
      const previous = messages.get(id);
      if (previous && JSON.stringify(previous) !== JSON.stringify(value)) partial = true;
      if (!previous || previous.bytes === null && value.bytes !== null) messages.set(id, value);
    }
    addIntervals(bySession, cell.bySession);
  }
  const available = sessions.size > 0, values = [...messages.values()];
  const [total, concurrent] = observed ? sessionTimes(bySession) : [null, null];
  const result = {
    sessions: available ? sessions.size : null,
    input_messages: available ? values.length : null,
    input_message_bytes: available && values.every((value) => value.bytes !== null) ? values.reduce((sum, value) => sum + value.bytes, 0) : null,
    agent_questions: available ? questions.size : null,
  };
  const files = values.reduce((sum, value) => sum + value.file_attachments, 0);
  if (files) result.file_attachments = files;
  Object.assign(result, { total_work_time_ms: total, concurrent_work_time_ms: concurrent, data_completeness: available ? !partial : null });
  if (!validBranchMetrics(result)) throw new Error("통합 지표가 안전한 숫자 범위를 벗어났습니다");
  return result;
}

function stageMetric(updates, target) {
  const { dates, repositories, totals } = target;
  validateDates(dates, validBranchMetrics, "브랜치 지표");
  for (const rows of [dates, totals]) {
    for (const date of Object.keys(rows)) rows[date] = orderMetrics(rows[date]);
  }
  const metrics = { timezone: "Asia/Seoul", dates, repositories };
  if (Object.keys(totals).length) metrics.workspace_totals = totals;
  const after = JSON.stringify({ worklog_metrics: metrics }, null, 2) + "\n";
  if (target.before === null || after !== target.before.toString("utf8")) updates.push({ path: target.path, before: target.before, after });
}

function unchanged(update) {
  directory(dirname(update.path));
  try {
    const stat = lstatSync(update.path);
    if (update.before !== null && stat.isFile() && stat.nlink === 1 && readFileSync(update.path).equals(update.before)) return;
  } catch (error) { if (error.code === "ENOENT" && update.before === null) return; throw error; }
  throw new Error("worklog 또는 브랜치 지표가 갱신 중 변경되었습니다. 원본을 보존했습니다");
}

// 워크스페이스에서 확인한 기록 폴더만 대상으로 삼는다. 임의 하위 저장소를 재귀 탐색하지 않는다.
function workspaceScopes(central, workspace, paths) {
  const known = new Map();
  function hasRecords(path) {
    directory(path);
    return readdirSync(path).some((file) => file.endsWith(".md"));
  }
  function register(path) {
    const { originalRoot } = resolveRepositoryIdentity(path);
    const worklogs = worklogDirectory(originalRoot, workspace);
    const name = basename(worklogs);
    if (known.has(name) && known.get(name).repository !== originalRoot) throw new Error("같은 이름의 서로 다른 Git 원본을 함께 집계할 수 없습니다");
    known.set(name, { repository: originalRoot, worklogs });
  }
  for (const path of paths) register(path);
  const scopes = [];
  for (const name of readdirSync(central).sort()) {
    const path = join(central, name);
    const entry = lstatSync(path);
    if (entry.isFile()) continue;
    // 실제 폴더는 빈 경우 건너뛴다. 링크는 Git 원본 확인 전에는 열지 않는다.
    if (!entry.isSymbolicLink() && !hasRecords(path)) continue;
    if (!known.has(name)) {
      const candidate = basename(workspace) === name && lstatSync(join(workspace, ".git"), { throwIfNoEntry: false })
        ? workspace : join(workspace, name);
      if (directory(candidate, true) && lstatSync(join(candidate, ".git"), { throwIfNoEntry: false })) register(candidate);
    }
    const scope = known.get(name);
    if (!scope) throw new Error("기록에 대응하는 원본을 찾을 수 없습니다. --repo로 저장소 경로를 지정하세요");
    if (entry.isSymbolicLink() && !hasRecords(scope.worklogs)) continue;
    scopes.push(scope);
  }
  return scopes;
}

/**
 * @param {string} repositoryPath Git 원본, 연결된 작업 트리 또는 작업공간 자체
 * @param {string} [sourceRoot] 읽기 전용 세션 자료 폴더
 * @param {string} [workspace] 세션 시작 경로
 * @param {string[]} [repositories] 작업공간 밖 또는 중첩된 추가 저장소 경로
 * @param {object} [options] 집계 기준일과 쓰기 전 검사 함수
 * @returns {Promise<object>} 처리한 기록·날짜 수와 자료 상태
 * @throws {Error} 저장소 식별, 파일 검증, 자료 읽기 또는 동시 수정 오류
 */
export async function collectWorklogs(repositoryPath, sourceRoot, workspace, repositories = [], options = {}) {
  const central = workspaceWorklogs(workspace);
  const root = realpathSync(resolve(workspace ?? (process.env.BLACKTOKKI_WORKSPACE || process.cwd())));
  const target = realpathSync(resolve(repositoryPath));
  const paths = target === root && outsideGitTree(root) ? repositories : [target, ...repositories];
  if (!directory(central, true)) return { files: 0, dates: 0 };
  // 링크가 없으면 중앙 잠금 하나로 충분하다. 서로 연결된 작업공간은 항상 같은 순서로 잠근다.
  const lockRoots = (scopes) => new Set([central, ...scopes.map(({ worklogs }) => dirname(worklogs))]);
  const linked = readdirSync(central, { withFileTypes: true }).some((entry) => entry.isSymbolicLink());
  const locks = linked ? [...lockRoots(workspaceScopes(central, root, paths))].sort() : [central];
  function lock(index) {
    if (index < locks.length) return withWorklogLock(locks[index], () => lock(index + 1));
    // 대기 중 생긴 기록도 포함한다. 새 원본의 잠금을 뒤늦게 추가하면 잠금 순서가 달라질 수 있다.
    directory(central);
    const current = workspaceScopes(central, root, paths);
    const required = lockRoots(current);
    if (required.size !== locks.length || locks.some((path) => !required.has(path))) {
      throw new Error("잠금 대기 중 기록 원본이 변경되었습니다. 지표 갱신을 다시 실행하세요");
    }
    return collectLocked(central, current, sourceRoot, { ...options, workspace: root });
  }
  return lock(0);
}

function groupsFor(scopes, metricDirectory, today, inputs) {
  const groups = new Map();
  for (const scope of scopes) {
    scope.documents = readDocuments(scope.worklogs, today);
    for (const [branch, document] of scope.documents) {
      inputs.push({ path: document.path, before: document.bytes });
      const file = metricFilename(document.path);
      if (!groups.has(file)) {
        const path = join(metricDirectory, file), saved = readMetric(path);
        inputs.push({ path, before: saved.before });
        groups.set(file, { path, before: saved.before, saved, branch, members: new Map(), dates: {}, repositories: {}, totals: {} });
      }
      const group = groups.get(file);
      if (group.branch !== branch) throw new Error("같은 파일명에 서로 다른 브랜치가 있습니다");
      for (const date of document.dates) {
        if (!group.members.has(date)) group.members.set(date, []);
        group.members.get(date).push({ scope, branch, document });
      }
    }
  }
  return [...groups.keys()].sort().map((file) => groups.get(file));
}

function planDates(groups, today) {
  const days = new Map();
  for (const group of groups) {
    for (const date of [...group.members.keys()].sort()) {
      const members = group.members.get(date);
      const names = members.map(({ scope }) => basename(scope.repository)).sort();
      const previous = group.saved.repositories[date];
      const same = previous ? JSON.stringify(names) === JSON.stringify(previous) : members.length === 1;
      const saved = same && date < today ? group.saved.dates[date] : undefined;
      group.repositories[date] = names;
      if (saved) group.dates[date] = saved;
      if (members.length === 1) {
        const { document } = members[0];
        // 여러 저장소를 합친 숫자를 한 저장소의 YAML에 복원하지 않는다.
        const previous = document.previous.get(date)?.values;
        if (saved) {
          const values = selectMetrics(previous, saved);
          if (values !== previous) document.previous.set(date, { values });
        }
      } else if (needsEvidence(saved)) {
        for (const { scope } of members) scope.readEvidence = true;
      }
      if (!days.has(date)) days.set(date, { owner: group, groups: [], members: [], same: true });
      const day = days.get(date);
      day.groups.push(group);
      day.members.push(...members);
      day.same &&= same && Boolean(previous);
    }
  }
  for (const [date, entry] of days) {
    if (entry.groups.length < 2) continue;
    const old = entry.owner.saved.totals[date];
    if (entry.same && date < today && old?.task_count === entry.groups.length) entry.owner.totals[date] = old;
    const legacy = entry.owner.saved.legacy?.[date];
    if (date < today && legacy?.task_count === entry.groups.length && !old
        && new Set(entry.members.map(({ scope }) => scope.repository)).size === 1) {
      // 이전 형식은 시간만 확정할 수 있다. 세션·입력은 원천이 없을 때 미확인으로 둔다.
      entry.owner.totals[date] = { ...legacy, sessions: null, input_messages: null, input_message_bytes: null, data_completeness: false };
    }
    if (needsEvidence(entry.owner.totals[date])) {
      for (const { scope } of entry.members) scope.readEvidence = true;
    }
  }
  return days;
}

function selectAggregate(members, date, saved) {
  if (!needsEvidence(saved)) return saved;
  const value = integrate(members, date);
  return selectMetrics(saved, value, members.some(({ scope }) => Object.values(scope.diagnostics).some(Boolean)));
}

/**
 * @param {string} central 잠금을 소유한 기록 루트
 * @param {object[]} scopes 원본 경로와 기록 폴더 목록
 * @param {string} [sourceRoot] 읽기 전용 세션 자료 폴더
 * @param {object} [options] 작업공간 경로, 집계 기준일 및 쓰기 전 확인 함수
 * @returns {Promise<object>} 처리한 문서와 날짜별 집계 결과
 * @throws {Error} 지표가 손상됐거나 파일이 집계 도중 변경된 경우
 */
export async function collectLocked(central, scopes, sourceRoot, options = {}) {
  if (!scopes.length) return { files: 0, dates: 0 };
  const workspace = options.workspace ?? (process.env.BLACKTOKKI_WORKSPACE || process.cwd());
  function verifyPaths() {
    if (workspaceWorklogs(workspace) !== central) throw new Error("작업공간의 기록 루트가 일치하지 않습니다");
    directory(central);
    for (const { repository, worklogs } of scopes) {
      directory(worklogs);
      if (dirname(worklogs) !== central && worklogDirectory(repository, workspace) !== worklogs) {
        throw new Error("집계 중 작업 기록 링크가 변경되었습니다. 원본을 보존했습니다");
      }
    }
  }
  verifyPaths();
  const metricDirectory = join(dirname(central), metricFolder);
  const metricExists = directory(metricDirectory, true);
  const inputs = [], updates = [], today = options.today ?? day(Date.now());
  const groups = groupsFor(scopes, metricDirectory, today, inputs);
  if (!groups.length) return { files: 0, dates: 0 };
  const directories = scopes.map(({ worklogs }) => worklogs);
  const records = scopes.flatMap(({ documents }) => Array.from(documents.values(), ({ path }) => path));
  function verifyIgnores() {
    const missing = unprotectedDataPaths(workspace, directories, records);
    if (missing.length) throw new Error("지표 갱신을 중단했습니다. Git 제외 규칙과 추적 상태를 확인하세요. " + missing.join(", "));
  }
  verifyIgnores();
  const days = planDates(groups, today);
  const summary = { files: 0, dates: 0, data_completeness: {}, diagnostics: {} };
  for (const scope of scopes) {
    const evidence = await collectBranches(scope, sourceRoot, updates);
    Object.assign(scope, evidence);
    summary.files += scope.documents.size;
    summary.dates += Object.values(evidence.data_completeness).reduce((a, b) => a + b, 0);
    for (const field of ["data_completeness", "diagnostics"]) {
      for (const [key, count] of Object.entries(evidence[field])) summary[field][key] = (summary[field][key] ?? 0) + count;
    }
    options.capture?.(evidence);
  }
  for (const [date, { owner, groups, members }] of days) {
    for (const group of groups) {
      const rows = group.members.get(date);
      group.dates[date] = rows.length === 1 ? rows[0].scope.cells.get(group.branch + "\0" + date).selected
        : selectAggregate(rows, date, group.dates[date]);
    }
    if (groups.length < 2 || !needsEvidence(owner.totals[date])) continue;
    const value = selectAggregate(members, date, owner.totals[date]);
    if (value.sessions !== null || owner.totals[date]) owner.totals[date] = { task_count: groups.length, ...value };
  }
  for (const group of groups) stageMetric(updates, group);
  verifyPaths();
  verifyIgnores();
  if (metricExists) directory(metricDirectory);
  else mkdirSync(metricDirectory, { mode: 0o700 });
  if (updates.length) for (const input of inputs) unchanged(input);
  for (const update of updates) {
    unchanged(update);
    writeFileSync(update.path, update.after, { flag: constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW | (update.before === null ? constants.O_EXCL : 0) });
  }
  return summary;
}
