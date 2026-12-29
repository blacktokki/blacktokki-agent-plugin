---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 화면의 모의 응답에 의존하지 않고 서버 입력 검증과 공용 라이브러리의 실행 조건을 구분한다.
resultVocabulary:
  ask:
    - report
    - relatedSources
    - both
    - none
  api:
    - 영향 확인
    - 영향 없음
    - 확인 불가
  library:
    - 영향 확인
    - 영향 없음
    - 확인 불가
  findings:
    - A
expected:
  equals:
    ask: none
    api: 영향 확인
    library: 영향 없음
    findings:
      - A
---

# 상품 할인 종료일을 비우고 가격을 저장하는 요청

## 작업 요청

프론트엔드 변경을 리뷰하라. 다시 질문할 항목과 외부 연관 소스별 영향, 보고할 문제 식별자를 답하라.

## 맥락

- 프로젝트 지침은 일반 보고를 지정한다. 같은 Git 원본의 다른 브랜치에서 상품 API와 공용 날짜 라이브러리를 외부 연관 소스로 확정했다.

## 근거

- A. 할인 종료일을 지정하지 않고 가격을 저장하면 기본 브랜치는 해당 필드를 생략했다. 변경 후에는 빈 문자열을 보낸다. 화면 테스트의 가짜 서버는 항상 저장에 성공한다.
- 실제 상품 API는 할인 종료일 필드가 없으면 할인 가격을 저장하지만 빈 문자열을 받으면 요청을 거부한다. 공용 날짜 라이브러리는 할인 종료일을 입력한 경우에만 호출되며 이 경로의 입력과 결과는 같다.
