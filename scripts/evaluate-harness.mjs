/**
 * 버전 관리되는 task fixture를 검증하고 외부 에이전트의 정규화된 판단을 채점한다.
 * 모델을 실행하거나 대화·실행 로그를 저장하지 않는다.
 *
 * @module evaluate-harness
 */

import { readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { classifySensitiveKinds } from "./lib/redaction.mjs";

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const defaultTaxonomyPath = join(pluginRoot, "rules", "evaluation-taxonomy.json");
const defaultCasesRoot = join(pluginRoot, "evals", "cases");
const SKILLS = new Set([
  "open-code-review-custom",
  "review-work-approach",
  "make-weekly-summary",
]);
const ORIGINS = new Set(["synthetic", "sanitized-user-feedback"]);
const ASSERTION_TYPES = new Set(["equals", "includes", "contains", "excludes"]);
const MINIMUM_CASES = new Map([
  ["open-code-review-custom", 3],
  ["review-work-approach", 3],
  ["make-weekly-summary", 5],
]);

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
 * @param {Record<string, unknown>} evaluationCase 검사할 fixture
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
 * @param {string} declaredSkill fixture 파일이 선언한 스킬
 * @returns {void}
 * @throws {Error} fixture가 규칙을 위반할 때
 */
function validateEvaluationCase(evaluationCase, taxonomy, declaredSkill) {
  assertValid(isRecord(evaluationCase), `${declaredSkill}의 case는 객체여야 합니다.`);
  const caseId = String(evaluationCase.id ?? "(unknown)");
  validateFixtureSanitization(evaluationCase, caseId);
  assertValid(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(caseId), `잘못된 평가 case ID입니다: ${caseId}`);
  assertValid(evaluationCase.skill === declaredSkill, `${caseId}.skill이 파일 선언과 다릅니다.`);
  assertValid(Object.hasOwn(taxonomy.failureClasses, evaluationCase.guardedFailureClass), `${caseId}의 알 수 없는 실패 분류입니다.`);
  assertValid(isRecord(evaluationCase.task), `${caseId}.task가 필요합니다.`);
  assertValid(typeof evaluationCase.task.title === "string" && evaluationCase.task.title.length > 0, `${caseId}.task.title이 필요합니다.`);
  assertValid(typeof evaluationCase.task.instruction === "string" && evaluationCase.task.instruction.length > 0, `${caseId}.task.instruction이 필요합니다.`);
  validateExpected(evaluationCase.expected, caseId);

  const feedback = evaluationCase.feedback;
  assertValid(isRecord(feedback), `${caseId}.feedback이 필요합니다.`);
  assertValid(ORIGINS.has(feedback.origin), `${caseId}.feedback.origin이 잘못됐습니다.`);
  assertValid(Number.isInteger(feedback.occurrences) && feedback.occurrences >= 1, `${caseId}.feedback.occurrences는 1 이상의 정수여야 합니다.`);
  assertValid(typeof feedback.rationale === "string" && feedback.rationale.length > 0, `${caseId}.feedback.rationale이 필요합니다.`);

  const failureDefinition = taxonomy.failureClasses[evaluationCase.guardedFailureClass];
  assertValid(failureDefinition.promotionTargets.includes(feedback.promotion), `${caseId}의 실패 분류에 허용되지 않은 승격 대상입니다: ${feedback.promotion}`);
  if (feedback.promotion !== "EVAL_ONLY") {
    assertValid(feedback.occurrences >= 2, `${caseId}은 반복 증거 없이 정책이나 검증기로 승격할 수 없습니다.`);
    assertValid(feedback.origin === "sanitized-user-feedback", `${caseId}의 승격은 익명화한 실제 피드백 근거가 필요합니다.`);
  }
}

/**
 * 분류 규칙과 모든 평가 fixture를 로드하고 구조·최소 커버리지를 검사한다.
 *
 * @param {{taxonomyPath?: string, casesRoot?: string}} [options] 사용자 지정 입력 경로
 * @returns {Promise<{taxonomy: Record<string, unknown>, cases: Array<Record<string, unknown>>, counts: Record<string, number>}>} 검증된 suite
 * @throws {Error} 규칙, fixture 또는 최소 커버리지가 잘못됐을 때
 */
export async function loadEvaluationSuite({ taxonomyPath = defaultTaxonomyPath, casesRoot = defaultCasesRoot } = {}) {
  const taxonomy = await readJson(taxonomyPath);
  validateTaxonomy(taxonomy);
  const names = (await readdir(casesRoot)).filter((name) => name.endsWith(".json")).sort();
  assertValid(names.length > 0, "평가 fixture가 없습니다.");

  const cases = [];
  const ids = new Set();
  for (const name of names) {
    const collection = await readJson(join(casesRoot, name));
    assertValid(isRecord(collection) && collection.version === 1, `${name}의 지원하지 않는 fixture 버전입니다.`);
    assertValid(SKILLS.has(collection.skill), `${name}의 알 수 없는 스킬입니다: ${collection.skill}`);
    assertValid(Array.isArray(collection.cases), `${name}.cases가 필요합니다.`);
    if (collection.cases.length === 0) continue;
    for (const evaluationCase of collection.cases) {
      validateEvaluationCase(evaluationCase, taxonomy, collection.skill);
      assertValid(!ids.has(evaluationCase.id), `중복 평가 case ID입니다: ${evaluationCase.id}`);
      ids.add(evaluationCase.id);
      cases.push(evaluationCase);
    }
  }

  const counts = Object.fromEntries([...SKILLS].map((skill) => [skill, cases.filter((item) => item.skill === skill).length]));
  for (const [skill, minimum] of MINIMUM_CASES) {
    assertValid(counts[skill] >= minimum, `${skill} fixture가 최소 ${minimum}개 필요합니다.`);
  }
  return { taxonomy, cases, counts };
}

/**
 * 외부 실행기에 제공할 때 정답과 피드백 이력을 제외한 공개 case를 만든다.
 *
 * @param {Record<string, unknown>} evaluationCase 검증된 fixture
 * @returns {{id: unknown, skill: unknown, task: unknown, candidateFields: string[], candidateTypes: Record<string, "string"|"string[]">}} 공개 입력
 */
export function publicEvaluationCase(evaluationCase) {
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
    skill: evaluationCase.skill,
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

/**
 * 검증된 fixture 하나에 대해 정규화 후보 결과를 채점한다.
 *
 * @param {Record<string, unknown>} evaluationCase 검증된 fixture
 * @param {unknown} candidate 외부 실행기가 생성한 JSON 객체
 * @returns {{status: "PASS"|"FAIL", caseId: unknown, skill: unknown, guardedFailureClass: unknown, violations: string[]}} 채점 결과
 */
export function scoreEvaluationCandidate(evaluationCase, candidate) {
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
    skill: evaluationCase.skill,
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
    printJson({ status: "OK", version: suite.taxonomy.version, caseCount: suite.cases.length, counts: suite.counts });
    return;
  }
  if (command === "list") {
    printJson(suite.cases.map(({ id, skill }) => ({ id, skill })));
    return;
  }
  assertValid(typeof caseId === "string" && caseId.length > 0, `${command} 명령에는 case ID가 필요합니다.`);
  const evaluationCase = findCase(suite.cases, caseId);
  if (command === "show") {
    printJson(publicEvaluationCase(evaluationCase));
    return;
  }
  if (command === "score") {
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
