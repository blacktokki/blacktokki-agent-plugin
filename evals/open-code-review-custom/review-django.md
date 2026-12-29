---
version: 1
mode: scored
guardedFailureClass: CONTEXT_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 원본 저장소 product-api-v1의 서버 회귀를 웹 화면 영향 기준으로 누락하지 않는다.
resultVocabulary:
  userImpactFilter:
    - APPLY
    - SKIP
expected:
  equals:
    findings:
      - A
    userImpactFilter: SKIP
    reviewedFiles: "1"
---

# 운영 배치의 처리 결과 누락

## 작업 요청

product-api-v1 원본의 linked worktree 변경을 리뷰하라. 보고할 문제의 식별자를 고르고 사용자 피해가 큰 문제만 선별하는 필터의 적용 여부를 답하라.

## 맥락

- 작업 폴더 이름은 shop-web이다. 위임 리뷰에서 변경 파일 하나를 확인했다.

## 근거

- A. Django 배치의 report.py가 실패 건수를 항상 0으로 기록한다. main의 같은 입력에서는 2건으로 기록된다. 운영자가 실패 건을 식별하는 지표이며 사용자 화면에는 영향이 없다.
