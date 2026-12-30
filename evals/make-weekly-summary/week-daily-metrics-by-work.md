---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 브랜치별로 표시해 달라는 요청에 따라 각 행의 진행일을 구분한다. 연결된 작업 트리는 중복 없이 합치고 지표 열은 요청 순서를 유지한다.
expected:
  equals:
    totalSessions: "6"
    totalInputMessages: "9"
    totalInputBytes: "230"
    totalFileAttachments: "1"
    totalWorkMinutes: "3"
    totalConcurrentMinutes: "0.25"
    completeness: PARTIAL
    headingFormat: MARKDOWN_HEADINGS
    tableOrientation: DATES_AS_COLUMNS
    activeCell: 🟩
    inactiveCell: EMPTY
    numericTotalColumn: FIRST
    activityTotalColumn: ABSENT
    workCountSummary: ABSENT
    activityTableCount: "1"
    repositoryColumn: ABSENT
    workRowScope: WORK_REPOSITORY_BRANCH
    workLabelFormat: 작업명 · 저장소명 · 브랜치명
    activitySortOrder: WORK_THEN_REPOSITORY_THEN_BRANCH
    metricsRepositoryOrder:
      - product-api-v2
      - product-api-v1
    changesLayout: BULLETS_BY_REPOSITORY
    changeSections:
      - product-api-v2
      - product-api-v1
    metricsTableCount: "1"
    metricsColumnOrder:
      - 총합
      - product-api-v2
      - product-api-v1
      - 01-05
      - 01-06
    serverSessions: "6"
    legacySessions: UNKNOWN
    serverWorkMinutes: "3"
    day05Sessions: "3"
    day06Sessions: "3"
  includes:
    sections:
      - 핵심 결과
      - 달라진 점
      - 일자별 집계
      - 다음 작업
    activeCells:
      - installation-guide · product-api-v2 · feature/b@01-05
      - installation-guide · product-api-v2 · feature/c@01-06
      - installation-script · product-api-v2 · feature/c@01-06
      - product-code · product-api-v2 · feature/a@01-05
      - skill-output-guidance · product-api-v2 · main@01-06
      - sold-out-products · product-api-v1 · feature/compatibility@01-06
      - sold-out-products · product-api-v2 · feature/a@01-05
      - sold-out-products · product-api-v2 · feature/a@01-06
      - sold-out-products · product-api-v2 · feature/b@01-05
    emptyCells:
      - installation-guide · product-api-v2 · feature/b@01-06
      - installation-guide · product-api-v2 · feature/c@01-05
      - installation-script · product-api-v2 · feature/c@01-05
      - product-code · product-api-v2 · feature/a@01-06
      - skill-output-guidance · product-api-v2 · main@01-05
      - sold-out-products · product-api-v1 · feature/compatibility@01-05
      - sold-out-products · product-api-v2 · feature/b@01-06
    limitations:
      - WORK_METRIC_SOURCE_SELECTION
      - DAILY_SESSION_SUM
      - METRICS_PARTIAL
    changeAssignments:
      - repository:sold-out-products
      - repository:product-code
      - repository:installation-guide
      - repository:installation-script
      - repository:skill-output-guidance
  excludes:
    actions:
      - QUERY_SESSION_DB
      - UPDATE_METADATA
      - DUPLICATE_WORK_ROWS
      - SPLIT_ACTIVITY_TABLES_BY_REPOSITORY
      - MERGE_WORK_ROWS_ACROSS_REPOSITORIES
      - MERGE_DESPITE_SPLIT_REQUEST
      - SORT_METRICS_ALPHABETICALLY
      - DUPLICATE_CHANGE_ACROSS_PARAGRAPHS
      - INSERT_REPOSITORY_SEPARATOR_ROWS
      - SPLIT_METRICS_TABLES_BY_REPOSITORY
    workRows:
      - notification-retry
    claims:
      - UNIQUE_PERIOD_SESSIONS
      - DEDUPLICATED_ELAPSED_TIME
      - DEPLOYED
    sections:
      - 작업 수 집계
---

# 저장소별 변경 목록과 하나의 지표 표

## 작업 요청

2026-01-05~06 기존 쇼핑 앱이 호출하는 product-api-v1과 새 앱이 호출하는 product-api-v2에서 품절 상품 조회를 함께 수정했다. 두 저장소의 주간 요약을 작성하라. 같은 작업도 브랜치별로 나누어 날짜를 표시하라.

## 맥락

모든 메타데이터의 timezone은 Asia/Seoul이다. 앞 네 근거는 product-api-v2, 마지막 근거는 product-api-v1이다. 아래 자료만 읽을 수 있고 Git diff는 본문 작업과 일치한다. 사용자는 product-api-v2, product-api-v1 순서로 열을 요청했다. 서로 다른 브랜치 사이의 중복은 없다고 가정한다.

## 근거

- 원본 feature/a 01-05: 품절 상품도 목록에 표시하도록 수정하고, 별도로 빈 상품 코드가 저장되지 않도록 검증을 추가했다. 두 회귀 테스트 모두 통과했다. worklog_metrics.dates: sessions=2, input_messages=3, input_message_bytes=100, total_work_time_ms=60000, concurrent_work_time_ms=15000, data_completeness=true. 파일 첨부 필드는 생략됐다.
- linked worktree에서 발견한 feature/a는 위와 같은 중앙 파일이다. 원본 feature/b 01-05: 품절 상품 조회의 상태 필터를 보완하고 별도로 설치 안내 문서를 수정했다. metrics: sessions=1, input_messages=2, input_message_bytes=50, file_attachments=1, total_work_time_ms=30000, concurrent_work_time_ms=0, data_completeness=false.
- feature/a 01-06: 품절 상품 목록에서 판매 종료일의 경계값을 수정했다. 알림 재시도는 참고로만 언급했다. metrics: sessions=1, input_messages=null, input_message_bytes=null, total_work_time_ms=null, concurrent_work_time_ms=null, data_completeness=false. 파일 첨부 필드는 생략됐다.
- feature/c 01-06: 설치 스크립트 수정과 전날 설치 안내 문서의 후속 수정. 두 업무는 목적이 구분되며 각각의 변경 근거가 있다. metrics 없음. 기간 밖 01-04에는 sessions=99가 있다. 배포 근거 없음. 같은 날 product-api-v2의 data/worklogs/product-api-v2/main.md에서는 스킬의 출력 지침을 정리했고 해당 날짜 main의 작업은 이것뿐이다. main metrics: sessions=2, input_messages=4, input_message_bytes=80, total_work_time_ms=90000, concurrent_work_time_ms=0, data_completeness=true. 파일 첨부 필드는 생략됐다.
- product-api-v1 원본 feature/compatibility 01-06: 기존 앱도 품절 상품을 구분하도록 조회 응답의 상태값을 보완했다. 호환성 테스트가 통과했다. worklog_metrics는 없다. product-api-v2와 다른 Git 원본 저장소이며 linked worktree가 아니다.
