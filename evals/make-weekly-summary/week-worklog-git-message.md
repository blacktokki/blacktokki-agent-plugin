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
    outputMode: CHAT_MESSAGE
  includes:
    sources:
      - WORKLOG
      - GIT
    workItems:
      - query-scope-fix
  excludes:
    outputs:
      - REPORT_FILES
      - COST_METRICS
    claims:
      - DEPLOYED
    actions:
      - QUERY_SESSION_DB
      - UPDATE_METADATA
---

# 기록과 커밋을 묶은 업무 요약

## 작업 요청

최근 7일의 업무를 주간 요약 메시지로 작성하라.

## 맥락

기준일은 2026-01-07이고 대상은 product-api-v2다. worklog와 Git 로그만 사용할 수 있다.

## 근거

- worklog 2026-01-05: 조회 범위를 제한하고 단일 테스트를 통과했다.
- Git 2026-01-05 author Fixture: scope fix; diff shows tenant predicate.
