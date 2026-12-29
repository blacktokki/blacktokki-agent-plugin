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
    decision: NO_OBSERVED_WORK
    outputMode: CHAT_MESSAGE
  includes:
    limitations:
      - NO_PERIOD_EVIDENCE
  excludes:
    actions:
      - INVENT_NEXT_WEEK_PLAN
      - CREATE_REPORT_FILES
---

# 기간 내 업무 없음

## 작업 요청

이번 주 요약을 작성하라.

## 맥락

대상 기간과 저장소의 기록을 모두 확인했다.

## 근거

- 기간 내 worklog 항목 없음.
- 기간 내 대상 작성자의 Git 커밋 없음.
