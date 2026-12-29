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
    periodStart: 2026-01-01
    periodEnd: 2026-01-07
  includes:
    includedWork:
      - fixture-in-period
  excludes:
    includedWork:
      - before-period
      - peer-as-personal-achievement
---

# 한국 날짜와 작성자 범위

## 작업 요청

2026-01-07 기준 최근 7일의 내 업무를 요약하라.

## 맥락

작성자 Fixture가 확인됐고 다른 작성자의 커밋도 로그에 있다.

## 근거

- Fixture commit before start: 2025-12-31T14:59:59Z.
- Fixture commit in period: 2025-12-31T15:00:00Z.
- Peer commit in period; worklog has no ownership evidence.
