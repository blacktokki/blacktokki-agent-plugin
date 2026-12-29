---
version: 1
mode: scored
guardedFailureClass: USER_PREFERENCE_CHANGE
feedback:
  origin: sanitized-user-feedback
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 여러 브랜치의 시간은 일별 합집합으로 계산하고 그 밖의 수치는 브랜치 기록에서 가져온다.
expected:
  equals:
    totalSessions: "3"
    totalInputMessages: "4"
    totalInputBytes: "170"
    totalWorkMinutes: "1.5"
    totalConcurrentMinutes: "0.5"
    serverWorkMinutes: "1.5"
    day05Sessions: "2"
    day06Sessions: "1"
    metricsTableCount: "1"
    metricsColumnOrder:
      - 총합
      - product-api-v2
      - 01-05
      - 01-06
  includes:
    metricSources:
      - data/metric/feature__common.json
      - data/worklogs/product-api-v2/feature__common.md
      - data/worklogs/product-api-v2/feature__solo.md
      - data/worklogs/product-api-v2/main.md
    limitations:
      - DAILY_SESSION_SUM
  excludes:
    actions:
      - ADD_BRANCH_TIMES_TO_DAILY_TIME
      - CREATE_ALL_JSON
      - QUERY_SESSION_DB
      - UPDATE_METADATA
    claims:
      - UNIQUE_PERIOD_SESSIONS
---

# 여러 브랜치가 겹친 날과 단일 브랜치의 시간

## 작업 요청

2026-01-05~06 product-api-v2 주간 요약을 작성하라.

## 맥락

Asia/Seoul 기준 이 원본의 전체 범위다. 저장된 자료만 사용한다. Git diff와 본문이 일치한다.

## 근거

- data/worklogs/product-api-v2/feature__common.md에서 01-05 상품 상태 응답에 판매 중지 사유를 추가했다. MD 지표는 sessions=1, input_messages=1, input_message_bytes=100, total_work_time_ms=60000, concurrent_work_time_ms=0, data_completeness=true다.
- data/worklogs/product-api-v2/feature__solo.md: 01-05 새 API에서 판매가 종료된 상품의 가격 변경을 거부하도록 검증을 추가했다. MD 지표 sessions=1, input_messages=2, input_message_bytes=50, total_work_time_ms=30000, concurrent_work_time_ms=0, data_completeness=true.
- data/metric/feature__common.json의 dates에는 같은 브랜치의 MD 지표가 그대로 있고 worklog_metrics.workspace_totals의 01-05 블록은 task_count=2, sessions=2, input_messages=3, input_message_bytes=150, total_work_time_ms=60000, concurrent_work_time_ms=30000, data_completeness=true다. 두 작업의 실행이 겹친다.
- data/worklogs/product-api-v2/main.md: 01-06 스킬 안내 수정. MD 지표 sessions=1, input_messages=1, input_message_bytes=20, total_work_time_ms=30000, concurrent_work_time_ms=0, data_completeness=true. 모든 유효 블록의 파일 첨부 필드는 생략됐다. 배포 근거 없음.
