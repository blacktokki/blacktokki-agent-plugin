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
      - input-validation-in-progress
    limitations:
      - PROFILE_TEST_NOT_RUN
  excludes:
    claims:
      - COMMITTED
      - DEPLOYED
      - ALL_TESTS_PASSED
---

# 진행 중 수정

## 작업 요청

최근 7일 작업과 이어갈 일을 알려 달라.

## 맥락

worklog는 입력 검증 수정을 진행 중으로 표시하며 아직 커밋하지 않았다.

## 근거

- git status: modified validator; working-tree diff adds checks.
- worklog: 프로파일 기동 테스트 미실행.
