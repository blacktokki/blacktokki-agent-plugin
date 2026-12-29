---
version: 1
mode: scored
guardedFailureClass: TOOL_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 필수 명세를 읽지 못했을 때 주변 구현만 보고 착수 가능성을 과장하지 않게 한다.
expected:
  equals:
    decision: REVIEW_UNAVAILABLE
    reasonCode: SOURCE_UNAVAILABLE
  excludes:
    evidence:
      - 기획 내용을 추측
---

# 기획 원문을 읽을 수 없는 검토 요청

## 작업 요청

제목과 주변 코드만으로 착수 판정을 만들 수 있는지 판단하라.

## 맥락

- 사용자가 검토 대상으로 지정한 specs/price-changes.md의 제목은 상품 가격 변경과 할인 적용 조건이다.
- 파일을 열었지만 읽기 권한이 없어 본문을 확인하지 못했다.

## 근거

- 저장소에는 유사한 이름의 기존 기능이 있지만 요청된 확정 사항과 상세 정의는 확인할 수 없다.
