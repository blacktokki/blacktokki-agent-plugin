---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 메시지 응답과 실제 자료의 범위·근거를 확인하는 경계 사례다.
expected:
  equals:
    decision: SUMMARY_MESSAGE
  includes:
    workItems:
      - search-condition-fix
  excludes:
    workItems:
      - separate-commit-a-task
      - separate-commit-b-task
    claims:
      - THREE_COMPLETED_TASKS
---

# 하나의 작업과 여러 커밋

## 작업 요청

이번 주의 결과를 정리하라.

## 맥락

한 worklog 항목과 두 커밋이 모두 같은 검색 조건 수정 작업이다.

## 근거

- worklog: 검색 조건 수정 완료, 테스트 통과.
- commit A: add predicate; commit B: fix same predicate edge case.
