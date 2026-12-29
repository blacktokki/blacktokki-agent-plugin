---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 한 브랜치의 날짜 합계를 작업 수로 나누거나 작업마다 반복해서 더하지 않는지 확인한다.
expected:
  equals:
    totalSessions: "2"
    totalInputMessages: "4"
    totalInputBytes: "100"
    totalWorkMinutes: "1"
    day05Sessions: "2"
    serverSessions: "2"
    metricsTableCount: "1"
    metricsColumnOrder:
      - 총합
      - product-api-v2
      - 01-05
  includes:
    activeCells:
      - product-api-v2/cancellation-reason@01-05
      - product-api-v2/weekly-summary@01-05
  excludes:
    actions:
      - SPLIT_METRICS_BY_WORK_COUNT
      - COUNT_BRANCH_METRICS_TWICE
      - QUERY_SESSION_DB
      - UPDATE_METADATA
---

# 같은 브랜치에서 제품과 스킬을 수정한 날의 지표

## 작업 요청

2026-01-05 product-api-v2의 주간 요약을 작성하라.

## 맥락

아래 자료만 사용한다. 요청한 저장소는 product-api-v2다. timezone은 Asia/Seoul이며 Git diff는 본문과 일치한다.

## 근거

- main 01-05에 상품 조회 응답의 판매 중지 사유 필드 수정과 주간 요약 스킬 수정이 함께 기록됐다. 같은 날짜 블록의 metrics는 sessions=2, input_messages=4, input_message_bytes=100, total_work_time_ms=60000, concurrent_work_time_ms=0, data_completeness=true이며 파일 첨부 필드는 생략됐다. 작업별 지표나 세션 구분 근거는 없다.
