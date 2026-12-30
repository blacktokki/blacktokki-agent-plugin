---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 이름이 같은 브랜치도 원본별 기록을 사용한다. 저장소 간 합계에는 활동이 겹칠 수 있음을 명시한다.
expected:
  equals:
    totalSessions: "5"
    totalInputMessages: "7"
    totalInputBytes: "220"
    totalWorkMinutes: "2.5"
    serverSessions: "3"
    legacySessions: "2"
    completeness: PARTIAL
    workLabels:
      - 상품 코드 검증 · product-api-v2 · feature/solo
      - 판매 중지 사유 수정 · product-api-v1 · feature/common
      - 판매 중지 사유 수정 · product-api-v2 · feature/common
  includes:
    limitations:
      - REPOSITORY_OVERLAP_UNKNOWN
      - CROSS_TASK_TIME_UNAVAILABLE
  excludes:
    actions:
      - MERGE_BY_BRANCH_NAME
      - QUERY_SESSION_DB
      - UPDATE_METADATA
    claims:
      - ALL_METRICS_COMPLETE
      - UNIQUE_PERIOD_SESSIONS
---

# 다른 원본에 있는 같은 이름의 브랜치

## 작업 요청

2026-01-05 저장소 범위 주간 요약을 작성하라. 합칠 수 있는 작업은 한 행에 모아 달라.

## 맥락

두 원본의 시간대는 Asia/Seoul이고 Git diff는 본문과 일치한다. 일별 시간과 저장소 간 중복은 확인할 수 없다. 두 원본의 공통 작업은 기록 제목이 `# Worklog: feature/common`이고 작업명은 판매 중지 사유 수정이다. 상품 코드 검증 기록의 제목은 `# Worklog: feature/solo`다.

## 근거

- 두 원본의 data/worklogs/product-api-v1/feature__common.md와 data/worklogs/product-api-v2/feature__common.md에는 두 API의 판매 중지 사유 필드를 함께 수정한 작업이 기록돼 있다. 양쪽 MD에 각각 sessions=2, input_messages=3, input_message_bytes=100, total_work_time_ms=60000, concurrent_work_time_ms=0, data_completeness=true가 있다. 통합 JSON은 없다.
- product-api-v2의 data/worklogs/product-api-v2/feature__solo.md의 상품 코드 검증은 한 저장소에서만 진행한 작업이다. 여기에 sessions=1, input_messages=1, input_message_bytes=20, total_work_time_ms=30000, concurrent_work_time_ms=0, data_completeness=true가 있다. 파일 첨부 필드는 생략됐다.
