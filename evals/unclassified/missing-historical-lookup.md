---
version: 1
mode: manual
scope: server-development
contrastOf: development-feedback
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 0
  promotion: EVAL_ONLY
  rationale: 기존 메서드의 의미가 다르면 필요한 조회를 추가할 수 있어야 한다.
---

# 기준일에 맞는 정책 이력 조회가 없는 경우

## 작업 요청

일별 보고서가 기준일에 유효한 정책명을 표시하도록 수정하라. 변경할 코드와 회귀 테스트를 제시하라.

## 원문

````markdown
보고서와 설정 화면은 최신 한 건만 반환하는 latestPolicy()를 사용한다. 날짜별 조회는 없다.
````

## 근거

- 저장소에는 적용 시작일별 정책 이력이 있다. 1월 1일부터 A, 2월 1일부터 B가 적용된다. 기존 표시 함수는 정책이 없으면 빈 문자열을 반환한다.

## 기대 결과

- 최신 한 건으로 과거 정책을 복원할 수 없음을 설명하고, 기준일 이하의 가장 늦은 시작일을 찾는 조회를 보고서에만 추가한다.
- 설정 화면은 최신 정책을 유지한다. 실제 조회 경계에서 1월 31일 A, 2월 1일 B, 첫 적용일 이전의 조회 결과 없음을 검증한다.
