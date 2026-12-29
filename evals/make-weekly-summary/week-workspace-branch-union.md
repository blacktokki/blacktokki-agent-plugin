---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: sanitized-user-feedback
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 단일 브랜치의 전체 수치는 공통 JSON에서 한 번만 가져오고 원본별 수치는 각각의 YAML에서 읽는다.
expected:
  equals:
    totalSessions: "2"
    totalInputMessages: "2"
    totalInputBytes: "20"
    totalWorkMinutes: "1.5"
    totalConcurrentMinutes: "0.5"
    serverSessions: "2"
    legacySessions: "1"
  includes:
    metricSources:
      - data/metric/main.json
      - data/worklogs/product-api-v1/main.md
      - data/worklogs/product-api-v2/main.md
  excludes:
    actions:
      - QUERY_SESSION_DB
      - UPDATE_METADATA
---

# 같은 작업공간에서 한 세션으로 두 저장소를 수정한 날

## 작업 요청

2026-01-05의 전체 작업과 원본별 지표를 요약하라.

## 맥락

한 작업공간에 product-api-v1과 product-api-v2가 있다. 작성자와 Git diff가 모두 일치한다. 모든 날짜는 Asia/Seoul이고 main만 있다. 파일 첨부는 없다.

## 근거

- data/worklogs/product-api-v1/main.md의 상품 조회 응답 보완. YAML은 sessions=1, input_messages=1, input_message_bytes=10, total_work_time_ms=60000, concurrent_work_time_ms=0, data_completeness=true다.
- data/worklogs/product-api-v2/main.md의 상품 조회 호환성 보완. YAML은 sessions=2, input_messages=2, input_message_bytes=20, total_work_time_ms=90000, concurrent_work_time_ms=30000, data_completeness=true다.
- data/metric/main.json의 worklog_metrics.repositories에 해당 날짜의 두 원본이 모두 있다. dates에는 sessions=2, input_messages=2, input_message_bytes=20, total_work_time_ms=90000, concurrent_work_time_ms=30000, data_completeness=true가 있다.
