/**
 * 텍스트에서 확정 민감정보와 문맥 검토 대상을 분류하는 공용 라이브러리입니다.
 * 정규식 결과는 안전성의 최종 판정이 아니며 reviewKinds는 스킬의 의미 검토가 필요합니다.
 * @module redaction
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const LIBRARY_DIRECTORY = resolve(fileURLToPath(new URL(".", import.meta.url)));

/**
 * @typedef {object} RedactionPattern
 * @property {string} kind 발견 종류
 * @property {"blocking"|"review"} classification 발견 분류
 * @property {string} pattern 정규식 원문
 * @property {string} flags 정규식 플래그
 * @property {string} replacement 마스킹 대체 문자열
 */

/** @type {{patterns: RedactionPattern[]}} */
const REDACTION_RULES = JSON.parse(readFileSync(resolve(LIBRARY_DIRECTORY, "../../rules/redaction.json"), "utf8"));
const BLOCKING_PATTERNS = compilePatterns("blocking");
const REVIEW_PATTERNS = compilePatterns("review");

/**
 * 규칙의 패턴을 분류별 정규식으로 컴파일합니다.
 * @param {"blocking"|"review"} classification 분류
 * @returns {Array<[string, RegExp]>} 종류와 정규식 목록
 */
function compilePatterns(classification) {
  if (!Array.isArray(REDACTION_RULES.patterns)) throw new Error("민감정보 규칙의 patterns가 올바르지 않습니다");
  for (const entry of REDACTION_RULES.patterns) {
    if (!entry.kind || !["blocking", "review"].includes(entry.classification)
      || !entry.pattern || typeof entry.flags !== "string" || !entry.replacement) {
      throw new Error("민감정보 규칙 항목이 올바르지 않습니다");
    }
  }
  return REDACTION_RULES.patterns
    .filter((entry) => entry.classification === classification)
    .map((entry) => {
      return [entry.kind, new RegExp(entry.pattern, entry.flags)];
    });
}

/**
 * @typedef {object} SensitiveClassification
 * @property {string[]} blockingKinds 즉시 차단해야 하는 종류
 * @property {string[]} reviewKinds 의미 검토가 필요한 종류
 */

/**
 * 주어진 패턴 집합에서 발견된 종류를 반환합니다.
 * @param {string} value 검사할 텍스트
 * @param {Array<[string, RegExp]>} patterns 검사 패턴
 * @returns {string[]} 발견된 종류
 */
function matchingKinds(value, patterns) {
  return patterns.flatMap(([kind, pattern]) => {
    pattern.lastIndex = 0;
    return pattern.test(value) ? [kind] : [];
  });
}

/**
 * 텍스트의 민감정보 후보를 확정 차단과 문맥 검토 대상으로 분류합니다.
 * @param {string} value 검사할 텍스트
 * @returns {SensitiveClassification} 분류 결과
 */
export function classifySensitiveKinds(value) {
  return {
    blockingKinds: matchingKinds(value, BLOCKING_PATTERNS),
    reviewKinds: matchingKinds(value, REVIEW_PATTERNS),
  };
}
