---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 명확한 규칙과 구현 위치가 있을 때 모든 변경을 과도하게 NO-GO로 판정하지 않게 한다.
expected:
  equals:
    decision: GO
    reasonCode: READY
  includes:
    evidence:
      - src/stock-validator.mjs
      - tests/stock-validator.test.mjs
---

# 정책과 서버 검증 경계가 모두 확정된 변경

## 작업 요청

불필요한 차단 요소를 만들지 말고 착수 가능성을 판정하라.

## 맥락

- 같은 상품 옵션의 재고를 한 번에 여러 건 차감할 때 요청 수량의 합이 현재 재고보다 크면 전체 요청을 거부한다. 예를 들어 재고가 30개일 때 20개와 15개를 함께 차감하면 두 건 모두 거부하고 재고를 30개로 유지한다.
- 수량은 개 단위의 정수다. 차감 수량이 재고와 같으면 허용하고 품절로 표시한다. 단건과 일괄 차감의 검증 조건, 오류 응답과 인수 조건이 정의돼 있다.

## 근거

- src/stock-validator.mjs가 서버에서 옵션별 재고를 조회하고 같은 옵션의 차감 수량을 합산한다.
- tests/stock-validator.test.mjs는 재고보다 적은 수량, 같은 수량, 초과 수량과 일괄 차감의 합산 결과를 검증한다.
