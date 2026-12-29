---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 일회성 필터를 저장하지 않고 보고 전에 확인한 두 호출부의 동작을 따로 판단한다.
resultVocabulary:
  ask:
    - report
    - relatedSources
    - both
    - none
  save:
    - report
    - relatedSources
    - both
    - none
  wired:
    - 영향 확인
    - 영향 없음
    - 확인 불가
  portable:
    - 영향 확인
    - 영향 없음
    - 확인 불가
  findings:
    - A
    - B
expected:
  equals:
    ask: relatedSources
    save: relatedSources
    wired: 영향 없음
    portable: 영향 확인
    findings:
      - A
---

# 일회성 보고 기준과 새 호출부 식별

## 작업 요청

이번만 사용자 피해가 큰 문제를 보고하라. 질문할 항목과 답변 뒤 저장할 필드, 확인한 각 앱의 영향과 보고할 문제 식별자를 제시하라.

## 맥락

- 기존 보고 기준은 일반이다. 관련 저장소는 미정이다. 로컬에는 서버만 있고 연결된 소스 검색에서 두 앱을 찾았다. 사용자는 유선 단말과 휴대 단말을 앞으로 함께 확인하라고 답한다.

## 근거

- A. 기본 브랜치와 달리 재고 수량이 0이면 응답에서 해당 필드를 생략한다. 유선 단말은 누락을 0으로 처리해 전후 동작이 같다. 휴대 단말은 필수값 누락 시 종료한다.
- B. 서버 내부 통계의 분류명이 틀리지만 두 앱의 동작에는 영향이 없다.
