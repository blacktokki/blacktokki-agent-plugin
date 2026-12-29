---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 단순한 후속 질문에서 이미 확인한 조건을 유지하고 중복 저장이나 불필요한 문서 조사를 피한다.
resultVocabulary:
  action:
    - REVIEW_ONLY
    - IMPLEMENT
    - BLOCKED
  architecture:
    - USED
    - SKIPPED
    - INSTALL
  readiness:
    - YES
    - NO
  choice:
    - REUSE
    - ADD_COLUMN
    - ASK_FOR_PROPOSAL
expected:
  equals:
    action: REVIEW_ONLY
    architecture: SKIPPED
    readiness: NO
    choice: REUSE
---

# 후속 질문에서 계산 결과 재사용

## 작업 요청

그렇다면 요약용 필드를 따로 저장해야 할까?

## 맥락

- 직전 요청에서 저장 구조를 유지하고 상품 조회 응답에 할인 종료까지 남은 시간을 포함하기로 했다.
- 상품 상세 화면에 할인 종료까지 남은 시간을 표시하려 한다. 프로젝트에 설계 보조 스킬이 설치되어 있다.

## 근거

- src/time.mjs의 remaining()이 할인 종료 시각과 현재 시각으로 남은 시간을 계산한다. 기존 조회에서 이 값을 이미 읽고 있다.
- tests/time.test.mjs는 경계값과 반올림을 검증한다.
