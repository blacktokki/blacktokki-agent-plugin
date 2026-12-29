---
version: 1
mode: scored
guardedFailureClass: CONTEXT_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 이미 확정된 대상은 재사용한다. 호출부는 근거로만 사용하고 접근할 수 없는 앱의 호환성을 단정하지 않는다.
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
  web:
    - 영향 확인
    - 영향 없음
    - 확인 불가
  tablet:
    - 영향 확인
    - 영향 없음
    - 확인 불가
  desktop:
    - 영향 확인
    - 영향 없음
    - 확인 불가
expected:
  equals:
    ask: report
    save: report
    web: 영향 확인
    tablet: 영향 없음
    desktop: 확인 불가
    reviewedFiles: "1"
---

# 상품 등록 후 상세 화면을 여는 클라이언트

## 작업 요청

상품 API를 리뷰하라. 처음에 물을 항목, 답변 뒤 저장할 필드, 웹·태블릿·데스크톱 영향 판정, 검토 파일 수를 제시하라.

## 맥락

- 프로젝트 지침에 별도 기준이 없다. 같은 원본의 다른 브랜치에 외부 연관 소스로 웹·태블릿·데스크톱만 확정했다. 어제 리뷰 결과에는 큰 문제만 보고했다는 문장이 있다.
- 첫 질문에 사용자는 앞으로 일반 기준으로 보고하라고 답한다. 위임 검토에서 변경 파일 한 개를 확인했다.

## 근거

- 기본 브랜치에서는 상품 등록에 성공하면 productId를 반환하지만 변경 후에는 이 값이 빠진다.
- 웹은 응답에 productId가 없으면 방금 등록한 상품의 상세 화면을 열지 못한다. 태블릿은 별도 버전의 응답을 쓰고 그 경로와 화면 동작이 동일함을 확인했다. 데스크톱 소스는 읽기 권한이 없다.
