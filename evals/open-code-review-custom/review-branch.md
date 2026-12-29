---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 요청한 비교 범위와 main 끝을 구분하고 기존 원인에서 늘어난 피해를 놓치지 않는다.
expected:
  equals:
    findings:
      - B
    reviewedFiles: "2"
  contains:
    impact:
      - 일괄
---

# 서버의 내보내기 변경

## 작업 요청

product-api-v2의 release 기준 기능 브랜치를 리뷰하라. 아래는 위임 리뷰에서 확인한 전체 근거다. 보고할 문제는 식별자로 표시하라.

## 맥락

- 플러그인을 처음 사용할 때 위임 스킬이 이 작업 트리의 .agents/skills에 설치됐다. 검토 대상 두 파일을 모두 검토했다.

## 근거

- A. Export.java의 빈 목록 내보내기가 실패한다. release에서는 성공한다. main 끝 커밋과 기능 브랜치는 같은 입력에서 같은 빈 배열 참조로 실패하고 피해도 같다.
- B. Batch.java가 단건 처리기를 일괄 처리에도 호출하기 시작했다. main에서는 단건만 실패한다. 기능 브랜치에서는 한 건의 오류로 일괄 작업 전체가 취소된다.
