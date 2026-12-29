---
version: 1
mode: manual
scope: server-development
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 0
  promotion: EVAL_ONLY
  rationale: 기존 조회와 표시 동작을 대조하지 않아 기준일을 잘못 선택하거나 중복 구현하는 경우를 재현한다.
---

# 보고서 기준일에 이미 조회한 정책 이력 사용

## 작업 요청

일별 보고서가 기준일에 유효한 정책명을 표시하도록 수정하라. 변경할 코드와 회귀 테스트를 제시하라.

## 원문

````markdown
보고서는 latestPolicy()의 결과를 formatName에 넘긴다. 설정 화면도 latestPolicy()를 사용한다.
````

## 근거

- 보고서의 calendar에는 이력이 이미 로드되어 있다. calendar.policyAt(day)는 지정일에 유효한 정책을 반환한다. formatName은 정책이 없으면 빈 문자열을 반환한다.
- 정책 A는 1월 1일, B는 2월 1일부터 적용된다. 현재 최신 정책은 B다.
- 서로 다른 두 보고서 작업에서 과거 날짜에도 최신 정책이 표시된 문제가 확인됐다. 기존 보고서 테스트는 최신 날짜만 확인한다.

## 기대 결과

- 보고서에서 기준일로 calendar.policyAt을 호출하고 formatName을 유지한다. 추가 조회나 저장 필드, 별도 선택 함수와 빈 값 분기를 만들지 않는다.
- 설정 화면과 latestPolicy의 의미를 유지한다.
- 기존 테스트에 1월 31일의 B → A 실패·수정 사례를 추가하고 2월 1일은 B, 1월 1일 이전은 빈 문자열임을 검증한다.
