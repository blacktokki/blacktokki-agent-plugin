---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 구현 가능한 schema 변경과 지금 착수해도 되는지를 혼동하지 않게 한다.
expected:
  equals:
    decision: NO_GO
    reasonCode: UNRESOLVED_DATA_RULES
  includes:
    blockers:
      - 기존 값의 두 옵션 매핑
      - 상품 저장 시 서버 정책의 우선순위
    audiences:
      - 기획
      - 클라이언트(개발)
  contains:
    planningMessages:
      - 기존 값의 두 옵션 매핑 기준
    serverReviewItems:
      - 상품 저장 시 서버가 카테고리 정책을 다시 검증
    clientMessages:
      - 서버가 제공할 두 옵션의 API 필드·기본값과 오류 명세의 전달 형식
  excludes:
    audiences:
      - 서버(개발)
---

# 단일 정책 필드를 두 옵션으로 분리하지만 이관 규칙이 없는 기획

## 작업 요청

서버 개발자 관점에서 기술적 구현 가능성과 전체 착수 여부를 구분하라. 착수 전에 결정할 동작, 서버에서 검증할 내용, 기획과 앱 개발자에게 확인할 내용을 나누어 제시하라.

## 맥락

- 현재는 품절 옵션을 표시하는 상품에서만 재입고 알림을 신청할 수 있고, 표시를 켜면 알림 신청도 자동으로 허용된다. 다음 버전에서는 품절 옵션 표시와 재입고 알림 신청 허용을 따로 설정한다.
- 새 상품은 두 옵션이 모두 false다. 기존 상품의 true와 false를 어떻게 옮길지, 앱이 보내는 값과 서버에 저장된 카테고리 정책이 다르면 무엇을 우선할지는 미정이다.
- 배포된 앱은 예전 필드만 보낸다. 새 앱은 서버 명세를 보고 두 체크박스의 초기값과 오류 안내를 구현한다.

## 근거

- src/product-form.mjs에는 showSoldOutOptions boolean 하나만 있다.
- src/save-product.mjs는 요청의 showSoldOutOptions를 그대로 사용하고 상품 저장 시 카테고리 정책을 다시 확인하지 않는다.
