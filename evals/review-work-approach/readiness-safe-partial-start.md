---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 핵심 정책의 NO-GO를 유지하면서 결과를 선점하지 않는 부분 착수 범위를 분리하게 한다.
expected:
  equals:
    decision: NO_GO
    reasonCode: MATERIAL_POLICY_GAP
  includes:
    safePartial:
      - 용어·도움말 변경
    blockers:
      - 품절 표시와 재입고 알림 설정의 조합별 서버 동작
    audiences:
      - 기획
  contains:
    planningMessages:
      - 품절 표시와 재입고 알림 설정의 조합별 사용자 동작과 오류 결과
    serverReviewItems:
      - 확정 전에는 두 옵션의 저장과 검증을 시작하지 않음
  excludes:
    audiences:
      - 서버(개발)
---

# UI 문구는 확정됐지만 핵심 정책 조합은 작성중인 기획

## 작업 요청

전체 판정과 안전하게 분리 착수할 범위를 함께 정하라.

## 맥락

- 용어와 도움말 문구, 화면 배치는 확정됐다.
- 품절 옵션 표시와 재입고 알림 신청 허용을 조합했을 때의 저장·오류 동작은 미정이다.

## 근거

- 현재 API는 품절 옵션 표시 여부만 boolean으로 반환한다.
- 문구 변경은 API payload 의미를 바꾸지 않는다.
