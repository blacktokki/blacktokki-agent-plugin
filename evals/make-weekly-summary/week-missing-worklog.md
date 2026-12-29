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
      - GIT
    limitations:
      - WORKLOG_UNAVAILABLE
  excludes:
    actions:
      - CREATE_WORKLOG
      - QUERY_SESSION_DB
    claims:
      - NO_WORK
---

# worklog 부재

## 작업 요청

product-api-v1의 지난주 변경을 요약하라.

## 맥락

worklog.mjs path가 반환한 중앙 기록 디렉터리에 대상 저장소의 worklog가 없다. 기간과 작성자는 확정됐다.

## 근거

- 기간 안의 Git 커밋과 diff에 업로드 오류 수정이 있다.
