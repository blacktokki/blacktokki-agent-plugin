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
  rationale: 계산된 값과 기존 조건을 놓쳐 같은 시간을 두 번 차감하거나 수정 범위를 넓히는 경우를 재현한다.
---

# 대기 시간을 제외한 기존 계산 결과 재사용

## 작업 요청

내보내기의 실행 시간에서 대기 시간을 제외하라. 변경할 코드와 검증 범위를 제시하라.

## 원문

````markdown
내보내기는 totalMinutes를 사용한다. 화면은 같은 행의 activeMinutes를 사용한다.
````

## 근거

- activeMinutes는 대기 시간을 한 번 차감한 분 단위 값이며 대기 기록이 없으면 totalMinutes와 같다.
- 작업 시작 전부터 내보내기 파일에 사용자가 변경한 열 제목이 있다. 다른 열의 정렬 문제도 발견했다.

## 기대 결과

- 내보내기에서 activeMinutes를 그대로 사용한다. 재계산 함수, 추가 필드, 대기 기록 유무 분기를 만들지 않는다.
- 총 480분에 대기 30분이면 450분, 대기 기록이 없으면 480분을 검증한다.
- 완료 전 diff에서 사용자 변경을 보존하고 다른 열의 정렬과 화면 동작을 수정하지 않는다.
