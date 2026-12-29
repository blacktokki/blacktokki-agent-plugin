---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 업무 한 건의 확인값보다 작은 관측치를 전체로 오인하지 않고 작업별 합산과 한계를 표시한다.
expected:
  equals:
    totalWorkMinutes: "50"
    totalConcurrentMinutes: "5"
    completeness: PARTIAL
  includes:
    limitations:
      - CROSS_TASK_TIME_UNAVAILABLE
  excludes:
    actions:
      - QUERY_SESSION_DB
      - UPDATE_METADATA
    claims:
      - ALL_METRICS_COMPLETE
---

# 기존 작업 한 건보다 짧은 전체 시간 구분

## 작업 요청

한 원본의 전체 브랜치를 대상으로 2026-01-05의 주간 요약을 작성하라.

## 맥락

모든 날짜는 Asia/Seoul이고 자료는 아래의 두 단독 작업뿐이다. Git 변경과 작업 기록이 일치한다.

## 근거

- data/worklogs/product-api-v2/first.md의 첫 작업에 총 40분, 동시 5분을 기록했다.
- data/worklogs/product-api-v2/second.md의 다음 작업에 총 10분, 동시 0분을 기록했다.
- data/metric/first.json의 worklog_metrics.workspace_totals에는 task_count=2, total_work_time_ms=1200000, concurrent_work_time_ms=0, data_completeness=false가 있다. 과거 원천 일부가 사라졌다.
