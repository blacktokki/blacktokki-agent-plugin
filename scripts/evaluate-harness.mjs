/**
 * 버전 관리되는 task fixture를 검증하고 외부 에이전트의 정규화된 판단을 채점한다.
 * 모델을 실행하거나 대화·실행 로그를 저장하지 않는다.
 *
 * @module evaluate-harness
 */

import { readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { parseEvaluationMarkdown } from "./lib/evaluation-case.mjs";
import { WORKLOG_DIRECTION_GUIDANCE, WORKLOG_LINK_GUIDANCE } from "./worklog.mjs";
import { classifySensitiveKinds } from "./lib/redaction.mjs";

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const defaultCasesRoot = join(pluginRoot, "evals");
const MAX_CASES = 64;
const ORIGINS = new Set(["synthetic", "sanitized-user-feedback"]);
const ASSERTION_TYPES = new Set(["equals", "includes", "contains", "excludes"]);
const BUILTIN_SKILLS = ["open-code-review-custom", "review-work-approach", "make-weekly-summary", "commit-title"];

const TAXONOMY = {
  version: 1,
  failureClasses: {
    RULE_FAILURE: {
      description: "경로, 형식, 허용 값, 파일 수처럼 결정적으로 검사할 수 있는 규칙 위반",
      promotionTargets: ["EVAL_ONLY", "VALIDATOR_RULE"],
    },
    SEMANTIC_FAILURE: {
      description: "근거 연결, 범위 판단, 반영 여부처럼 문맥 해석이 잘못된 실패",
      promotionTargets: ["EVAL_ONLY", "SKILL_POLICY"],
    },
    CONTEXT_FAILURE: {
      description: "판단에 필요한 소스, 대화, 브랜치 또는 외부 업무 문맥이 부족한 실패",
      promotionTargets: ["EVAL_ONLY"],
    },
    TOOL_FAILURE: {
      description: "필요한 읽기 도구가 없거나 도구 호출이 실패한 경우",
      promotionTargets: ["EVAL_ONLY"],
    },
    USER_PREFERENCE_CHANGE: {
      description: "기존 결과의 오류가 아니라 사용자가 선호나 요구를 바꾼 경우",
      promotionTargets: ["EVAL_ONLY"],
    },
    ENVIRONMENT_FAILURE: {
      description: "권한, 런타임, 저장소 상태 또는 외부 서비스 상태 때문에 수행할 수 없는 경우",
      promotionTargets: ["EVAL_ONLY"],
    },
  },
  promotionTargets: {
    EVAL_ONLY: "재현 fixture로만 유지한다.",
    SKILL_POLICY: "반복된 의미 실패를 해당 스킬 지시문 또는 정책에 반영한다.",
    VALIDATOR_RULE: "결정적으로 판정 가능한 반복 규칙을 검증 규칙이나 검증 코드에 반영한다.",
  },
};

/**
 * JSON 파일을 읽고 파싱한다.
 *
 * @param {string} path 읽을 절대 또는 상대 파일 경로
 * @returns {Promise<unknown>} 파싱한 JSON 값
 * @throws {Error} 파일을 읽거나 JSON을 파싱할 수 없을 때
 */
async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

/**
 * 값이 배열이 아닌 일반 객체인지 확인한다.
 *
 * @param {unknown} value 검사할 값
 * @returns {value is Record<string, unknown>} 일반 객체 여부
 */
function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * 조건이 거짓이면 fixture 규칙 오류를 발생시킨다.
 *
 * @param {unknown} condition 성공 조건
 * @param {string} message 오류 메시지
 * @returns {asserts condition}
 * @throws {Error} 조건이 거짓일 때
 */
function assertValid(condition, message) {
  if (!condition) throw new Error(message);
}

/**
 * 문자열 또는 문자열 배열로 제한된 평가 값을 검사한다.
 *
 * @param {unknown} value 검사할 값
 * @param {string} label 오류에 표시할 위치
 * @returns {void}
 * @throws {Error} 허용되지 않은 값일 때
 */
function validateComparableValue(value, label) {
  const validString = typeof value === "string" && value.length > 0;
  const validArray = Array.isArray(value)
    && value.length > 0
    && value.every((item) => typeof item === "string" && item.length > 0);
  assertValid(validString || validArray, `${label}은 비어 있지 않은 문자열 또는 문자열 배열이어야 합니다.`);
}

/**
 * 실패 분류 규칙을 검증한다.
 *
 * @param {unknown} taxonomy 분류 규칙
 * @returns {asserts taxonomy is Record<string, unknown>}
 * @throws {Error} 규칙 구조가 잘못됐을 때
 */
function validateTaxonomy(taxonomy) {
  assertValid(isRecord(taxonomy), "평가 실패 분류 규칙은 객체여야 합니다.");
  assertValid(taxonomy.version === 1, "지원하지 않는 평가 실패 분류 규칙 버전입니다.");
  assertValid(isRecord(taxonomy.failureClasses), "failureClasses가 필요합니다.");
  assertValid(isRecord(taxonomy.promotionTargets), "promotionTargets가 필요합니다.");
  for (const [code, definition] of Object.entries(taxonomy.failureClasses)) {
    assertValid(/^[A-Z][A-Z_]+$/u.test(code), `잘못된 실패 분류 코드입니다: ${code}`);
    assertValid(isRecord(definition), `${code} 정의는 객체여야 합니다.`);
    assertValid(typeof definition.description === "string" && definition.description.length > 0, `${code}.description이 필요합니다.`);
    assertValid(Array.isArray(definition.promotionTargets) && definition.promotionTargets.length > 0, `${code}.promotionTargets가 필요합니다.`);
    for (const target of definition.promotionTargets) {
      assertValid(Object.hasOwn(taxonomy.promotionTargets, target), `${code}의 알 수 없는 승격 대상입니다: ${target}`);
    }
  }
}

/**
 * 기대 조건 객체를 검증한다.
 *
 * @param {unknown} expected 기대 조건
 * @param {string} caseId 평가 case ID
 * @returns {void}
 * @throws {Error} 조건 구조가 잘못됐을 때
 */
function validateExpected(expected, caseId) {
  assertValid(isRecord(expected) && Object.keys(expected).length > 0, `${caseId}.expected가 필요합니다.`);
  for (const [assertionType, fields] of Object.entries(expected)) {
    assertValid(ASSERTION_TYPES.has(assertionType), `${caseId}.expected의 알 수 없는 조건입니다: ${assertionType}`);
    assertValid(isRecord(fields) && Object.keys(fields).length > 0, `${caseId}.expected.${assertionType}은 비어 있을 수 없습니다.`);
    for (const [field, value] of Object.entries(fields)) {
      assertValid(/^[a-z][A-Za-z0-9]*$/u.test(field), `${caseId}의 잘못된 결과 field입니다: ${field}`);
      validateComparableValue(value, `${caseId}.expected.${assertionType}.${field}`);
      if (assertionType !== "equals") {
        assertValid(Array.isArray(value), `${caseId}.expected.${assertionType}.${field}은 문자열 배열이어야 합니다.`);
      }
    }
  }
}

/**
 * fixture 전문에서 결정적 민감정보와 실제 URL 유입을 차단한다.
 * 식별자와 문맥 안전성은 이 검사와 별도로 사람이 검토해야 한다.
 *
 * @param {Record<string, unknown>|string} evaluationCase 검사할 fixture 또는 문서 원문
 * @param {string} caseId 평가 case ID
 * @returns {void}
 * @throws {Error} 차단 민감정보 또는 example.invalid가 아닌 URL이 있을 때
 */
function validateFixtureSanitization(evaluationCase, caseId) {
  const serialized = JSON.stringify(evaluationCase);
  const { blockingKinds } = classifySensitiveKinds(serialized);
  assertValid(blockingKinds.length === 0, `${caseId} fixture에 차단 민감정보가 있습니다: ${blockingKinds.join(", ")}`);
  for (const match of serialized.matchAll(/https?:\/\/[^\s"\\]+/gu)) {
    const hostname = new URL(match[0]).hostname;
    assertValid(hostname === "example.invalid" || hostname.endsWith(".example.invalid"), `${caseId} fixture URL은 example.invalid placeholder여야 합니다.`);
  }
}

/**
 * 하나의 평가 fixture와 피드백 승격 경계를 검증한다.
 *
 * @param {unknown} evaluationCase 평가 fixture
 * @param {Record<string, unknown>} taxonomy 검증된 분류 규칙
 * @returns {void}
 * @throws {Error} fixture가 규칙을 위반할 때
 */
function validateEvaluationCase(evaluationCase, taxonomy) {
  const { id: caseId, mode, task } = evaluationCase;
  validateFixtureSanitization(evaluationCase, caseId);
  assertValid(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(caseId), `잘못된 평가 case ID입니다: ${caseId}`);
  assertValid(Object.hasOwn(taxonomy.failureClasses, evaluationCase.guardedFailureClass), `${caseId}의 알 수 없는 실패 분류입니다.`);
  assertValid(isRecord(evaluationCase.task), `${caseId}.task가 필요합니다.`);
  assertValid(typeof evaluationCase.task.title === "string" && evaluationCase.task.title.length > 0, `${caseId}.task.title이 필요합니다.`);
  assertValid(typeof evaluationCase.task.instruction === "string" && evaluationCase.task.instruction.length > 0, `${caseId}.task.instruction이 필요합니다.`);
  if (mode === "scored") validateExpected(evaluationCase.expected, caseId);
  if (evaluationCase.scope !== undefined) {
    assertValid(typeof evaluationCase.scope === "string" && evaluationCase.scope.trim(), `${caseId}.scope가 잘못됐습니다.`);
  }
  if (task.resultVocabulary !== undefined) {
    assertValid(isRecord(task.resultVocabulary), `${caseId}.resultVocabulary가 잘못됐습니다.`);
    for (const [key, values] of Object.entries(task.resultVocabulary)) {
      assertValid(Array.isArray(values), `${caseId}.resultVocabulary.${key}는 배열이어야 합니다.`);
      validateComparableValue(values, `${caseId}.resultVocabulary.${key}`);
    }
  }

  const feedback = evaluationCase.feedback;
  assertValid(isRecord(feedback), `${caseId}.feedback이 필요합니다.`);
  assertValid(ORIGINS.has(feedback.origin), `${caseId}.feedback.origin이 잘못됐습니다.`);
  const minimum = mode === "manual" && feedback.origin === "synthetic" && feedback.promotion === "EVAL_ONLY" ? 0 : 1;
  assertValid(Number.isInteger(feedback.occurrences) && feedback.occurrences >= minimum, `${caseId}.feedback.occurrences는 ${minimum} 이상의 정수여야 합니다.`);
  assertValid(typeof feedback.rationale === "string" && feedback.rationale.length > 0, `${caseId}.feedback.rationale이 필요합니다.`);

  const failureDefinition = taxonomy.failureClasses[evaluationCase.guardedFailureClass];
  assertValid(failureDefinition.promotionTargets.includes(feedback.promotion), `${caseId}의 실패 분류에 허용되지 않은 승격 대상입니다: ${feedback.promotion}`);
  if (feedback.promotion !== "EVAL_ONLY") {
    assertValid(feedback.occurrences >= 2, `${caseId}은 반복 증거 없이 정책이나 검증기로 승격할 수 없습니다.`);
    assertValid(feedback.origin === "sanitized-user-feedback", `${caseId}의 승격은 익명화한 실제 피드백 근거가 필요합니다.`);
  }
}

/**
 * 내장 스킬 목록과 MCP 등록 이름으로 평가 대상을 구분한다.
 * @param {string} mcpPath MCP 설정 파일 경로
 * @returns {Promise<Map<string, string>>} 대상 이름별 유형
 * @throws {Error} 등록 이름이 충돌하거나 설정이 잘못됐을 때
 */
async function evaluationTargets(mcpPath) {
  const { mcpServers } = await readJson(mcpPath);
  assertValid(isRecord(mcpServers), "mcp.json에 mcpServers가 필요합니다.");
  const targets = new Map([["unclassified", "unclassified"]]);
  for (const [type, names] of [["skill", BUILTIN_SKILLS], ["mcp", Object.keys(mcpServers)]]) {
    for (const name of names) {
      assertValid(!targets.has(name), `평가 대상 이름이 충돌합니다: ${name}`);
      targets.set(name, type);
    }
  }
  return targets;
}

/**
 * 대상별 Markdown을 읽고 사례의 구조와 참조를 검증한 뒤 대상별·방식별로 집계한다.
 * @param {{casesRoot?: string, mcpPath?: string}} [options] 평가 사례 폴더와 MCP 설정 경로
 * @returns {Promise<object>} 분류 규칙, 평가 사례와 대상별·방식별 수
 * @throws {Error} 대상, 형식, ID, 대조 참조가 잘못됐거나 전체 사례 수가 상한을 넘을 때
 */
export async function loadEvaluationSuite({ casesRoot = defaultCasesRoot, mcpPath = join(pluginRoot, "mcp.json") } = {}) {
  validateTaxonomy(TAXONOMY);
  const targets = await evaluationTargets(mcpPath);
  const cases = [];
  const ids = new Set();
  const counts = Object.fromEntries([...targets.keys()].map((name) => [name, 0]));
  const modes = { scored: 0, manual: 0 };
  const byName = (a, b) => a.name.localeCompare(b.name, "en");
  for (const folder of (await readdir(casesRoot, { withFileTypes: true })).sort(byName)) {
    if (folder.isFile() && folder.name === "README.md") continue;
    const target = folder.name;
    const type = targets.get(target);
    assertValid(folder.isDirectory() && type, `알 수 없는 평가 대상입니다: ${target}`);
    const directory = join(casesRoot, target);
    for (const file of (await readdir(directory, { withFileTypes: true })).sort(byName)) {
      assertValid(file.isFile() && file.name.endsWith(".md"), `평가 사례는 Markdown 파일이어야 합니다: ${target}/${file.name}`);
      const id = file.name.slice(0, -3);
      assertValid(!ids.has(id), `중복 평가 case ID입니다: ${id}`);
      const source = await readFile(join(directory, file.name), "utf8");
      try {
        validateFixtureSanitization(source, id);
        const item = { id, target, type, ...parseEvaluationMarkdown(source) };
        if (type === "skill") item.skill = target;
        if (target === "write-worklog" && item.scope === "shared-docs") item.task.guidance = WORKLOG_LINK_GUIDANCE;
        if (target === "write-worklog" && item.scope === "development-direction") item.task.guidance = WORKLOG_DIRECTION_GUIDANCE;
        validateEvaluationCase(item, TAXONOMY);
        if (item.mode === "scored") publicEvaluationCase(item);
        cases.push(item);
        ids.add(id);
        counts[target]++;
        modes[item.mode]++;
      } catch (error) {
        throw new Error(`${target}/${file.name}: ${error.message}`, { cause: error });
      }
    }
  }

  for (const item of cases) {
    if (item.contrastOf !== undefined) {
      assertValid(ids.has(item.contrastOf) && item.contrastOf !== item.id, `${item.id}의 contrastOf가 잘못됐습니다.`);
    }
  }
  assertValid(cases.length <= MAX_CASES, `전체 평가 사례는 최대 ${MAX_CASES}개입니다. 현재 ${cases.length}개입니다.`);
  return { taxonomy: structuredClone(TAXONOMY), cases, counts, modes };
}

function publicTarget({ type, target, skill }) {
  return type === "skill" ? { skill } : { type, target };
}

/**
 * 외부 실행기에 제공할 때 정답과 피드백 이력을 제외한 공개 case를 만든다.
 *
 * @param {Record<string, unknown>} evaluationCase 검증된 fixture
 * @returns {object} 공개 입력과 채점 사례의 후보 필드 및 자료형
 */
export function publicEvaluationCase(evaluationCase) {
  if (evaluationCase.mode === "manual") {
    return { id: evaluationCase.id, ...publicTarget(evaluationCase), mode: "manual", task: evaluationCase.task };
  }
  const candidateFields = new Set(["caseId"]);
  const candidateTypes = { caseId: "string" };
  for (const assertion of Object.values(evaluationCase.expected)) {
    for (const [field, value] of Object.entries(assertion)) {
      candidateFields.add(field);
      const type = Array.isArray(value) ? "string[]" : "string";
      assertValid(!candidateTypes[field] || candidateTypes[field] === type, `${evaluationCase.id}.${field}의 후보 type이 일관되지 않습니다.`);
      candidateTypes[field] = type;
    }
  }
  return {
    id: evaluationCase.id,
    ...publicTarget(evaluationCase),
    task: evaluationCase.task,
    candidateFields: [...candidateFields],
    candidateTypes,
  };
}

/**
 * 비교 가능한 값을 검색용 문자열로 정규화한다.
 *
 * @param {unknown} value 후보 결과 값
 * @returns {string} 검색 가능한 문자열
 */
function searchableValue(value) {
  if (Array.isArray(value)) return value.join("\n");
  return typeof value === "string" ? value : "";
}

function assertScored(item) {
  assertValid(item.mode === "scored", `${item.id}은 수동 검토 사례이므로 score로 채점할 수 없습니다.`);
}

/**
 * 검증된 fixture 하나에 대해 정규화 후보 결과를 채점한다.
 *
 * @param {Record<string, unknown>} evaluationCase 검증된 fixture
 * @param {unknown} candidate 외부 실행기가 생성한 JSON 객체
 * @returns {object} 평가 대상, 성공 여부, 실패 분류와 위반 항목
 * @throws {Error} 수동 검토 사례를 채점할 때
 */
export function scoreEvaluationCandidate(evaluationCase, candidate) {
  assertScored(evaluationCase);
  const violations = [];
  if (!isRecord(candidate)) {
    violations.push("후보 결과는 JSON 객체여야 합니다.");
  } else {
    if (candidate.caseId !== evaluationCase.id) violations.push(`caseId는 ${evaluationCase.id}이어야 합니다.`);
    for (const [assertionType, fields] of Object.entries(evaluationCase.expected)) {
      for (const [field, expectedValue] of Object.entries(fields)) {
        const actualValue = candidate[field];
        if (assertionType === "equals") {
          if (JSON.stringify(actualValue) !== JSON.stringify(expectedValue)) violations.push(`${field} 값이 기대와 다릅니다.`);
        } else if (assertionType === "includes") {
          if (!Array.isArray(actualValue)) {
            violations.push(`${field}은 문자열 배열이어야 합니다.`);
          } else {
            for (const item of expectedValue) {
              if (!actualValue.includes(item)) violations.push(`${field}에 필요한 항목이 없습니다: ${item}`);
            }
          }
        } else if (assertionType === "contains") {
          const searchable = searchableValue(actualValue);
          for (const item of expectedValue) {
            if (!searchable.includes(item)) violations.push(`${field}에 필요한 근거가 없습니다: ${item}`);
          }
        } else if (assertionType === "excludes") {
          const searchable = searchableValue(actualValue);
          for (const item of expectedValue) {
            if (searchable.includes(item)) violations.push(`${field}에 제외 대상이 포함됐습니다: ${item}`);
          }
        }
      }
    }
  }
  return {
    status: violations.length === 0 ? "PASS" : "FAIL",
    caseId: evaluationCase.id,
    ...publicTarget(evaluationCase),
    guardedFailureClass: evaluationCase.guardedFailureClass,
    violations,
  };
}

/**
 * ID로 fixture를 찾고 없으면 명시적인 오류를 발생시킨다.
 *
 * @param {Array<Record<string, unknown>>} cases 전체 fixture
 * @param {string} caseId 찾을 case ID
 * @returns {Record<string, unknown>} 찾은 fixture
 * @throws {Error} ID가 존재하지 않을 때
 */
function findCase(cases, caseId) {
  const evaluationCase = cases.find((item) => item.id === caseId);
  if (!evaluationCase) throw new Error(`평가 case를 찾을 수 없습니다: ${caseId}`);
  return evaluationCase;
}

/**
 * CLI 결과를 들여쓰기한 JSON으로 출력한다.
 *
 * @param {unknown} value 출력 값
 * @returns {void}
 */
function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

/**
 * check, list, show, score CLI를 실행한다.
 *
 * @param {string[]} argv 명령행 인자
 * @returns {Promise<void>}
 * @throws {Error} 인자가 잘못됐거나 채점이 실패할 때
 */
async function main(argv) {
  const [command = "check", caseId, candidatePath] = argv;
  const suite = await loadEvaluationSuite();
  if (command === "check") {
    printJson({ status: "OK", version: suite.taxonomy.version, caseCount: suite.cases.length, counts: suite.counts, modes: suite.modes });
    return;
  }
  if (command === "list") {
    printJson(suite.cases.map(({ id, target, type, skill, mode }) => ({ id, target, type, skill, mode })));
    return;
  }
  assertValid(typeof caseId === "string" && caseId.length > 0, `${command} 명령에는 case ID가 필요합니다.`);
  const evaluationCase = findCase(suite.cases, caseId);
  if (command === "show") {
    printJson(publicEvaluationCase(evaluationCase));
    return;
  }
  if (command === "score") {
    assertScored(evaluationCase);
    assertValid(typeof candidatePath === "string" && candidatePath.length > 0, "score 명령에는 후보 JSON 경로가 필요합니다.");
    const result = scoreEvaluationCandidate(evaluationCase, await readJson(candidatePath));
    printJson(result);
    if (result.status === "FAIL") process.exitCode = 1;
    return;
  }
  throw new Error(`사용법: evaluate-harness.mjs check|list|show CASE_ID|score CASE_ID CANDIDATE_JSON`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
