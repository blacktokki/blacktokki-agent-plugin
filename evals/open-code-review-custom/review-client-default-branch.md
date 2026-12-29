---
version: 1
mode: scored
guardedFailureClass: CONTEXT_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 실제 기본 브랜치를 확인하고 저장소 이름만으로 보고 범위를 좁히지 않는다.
resultVocabulary:
  base:
    - main
    - master
    - unknown
  findings:
    - A
    - B
expected:
  equals:
    base: master
    findings:
      - B
---

# 클라이언트의 기본 브랜치 비교

## 작업 요청

shop-desktop 변경을 리뷰해 기본 브랜치 이름과 보고할 문제 식별자를 밝혀라.

## 맥락

- origin/HEAD는 origin/master다. 로컬 master가 있고 main은 없다. 위임 검토는 두 파일을 모두 확인했다.

## 근거

- A. 변경된 파일의 잘못된 날짜 표시가 같은 입력에서 master와 동일하게 재현된다.
- B. 새 캐시 처리로 저장 직후에 목록을 새로 고쳐야 변경이 보인다. master에서는 바로 보였다.
