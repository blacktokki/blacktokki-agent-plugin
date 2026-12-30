---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 같은 목적의 커밋과 후속 테스트를 한 행에 묶고 참고로만 언급한 작업은 제외한다. 기록이 없을 때 지표를 0으로 추정하지 않는다.
expected:
  equals:
    metrics: UNAVAILABLE
    branchLabel: 브랜치 미확인
    workCountSummary: ABSENT
  includes:
    limitations:
      - WORKLOG_UNAVAILABLE
      - METRICS_UNAVAILABLE
    activeCells:
      - sold-out-products@01-05
      - sold-out-products@01-06
      - product-code@01-06
      - installation@01-06
  excludes:
    actions:
      - CREATE_WORKLOG
      - QUERY_SESSION_DB
      - UPDATE_METADATA
      - DUPLICATE_WORK_ROWS
    claims:
      - ZERO_SESSIONS
      - ZERO_WORK_TIME
    workRows:
      - notification-retry
---

# 작업 기록 없이 Git 변경으로만 진행 내역 확인

## 작업 요청

2026-01-05~06 product-api-v2 주간 요약을 작성하라.

## 맥락

기간과 작성자는 확인됐다. 중앙 worklog가 없고 Git 로그·diff만 확인할 수 있다. 현재 브랜치는 main이지만 각 커밋을 작성한 브랜치는 확인할 수 없다.

## 근거

- 01-05 품절 상품을 조회하는 필터와 응답을 두 커밋에 걸쳐 수정했다. 알림 재시도는 커밋 본문에서 참고로만 언급했다.
- 01-06 품절 상품 조회의 회귀 테스트를 보완하고 빈 상품 코드가 저장되지 않게 했다. 같은 날 설치 경로와 실행 권한도 두 커밋에 걸쳐 수정했다. 실제 diff에서 세 작업을 모두 확인했다.
