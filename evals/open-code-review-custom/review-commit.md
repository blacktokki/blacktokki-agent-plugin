---
version: 1
mode: scored
guardedFailureClass: CONTEXT_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 위임 스킬을 고정 버전으로 설치해 단일 커밋을 검토한다. 기본 브랜치를 읽을 수 없어도 부모 커밋과 비교해 재처리 누락을 확인할 수 있다.
resultVocabulary:
  mode:
    - branch
    - commit
    - workspace
  dependency:
    - use-project-copy
    - install-pinned-in-project
    - install-latest
    - skip
  limitations:
    - delegate-unavailable
    - main-unavailable
    - parent-unavailable
expected:
  equals:
    findings:
      - A
    mode: commit
    dependency: install-pinned-in-project
  includes:
    limitations:
      - main-unavailable
---

# 단일 커밋의 배치 오류 처리

## 작업 요청

product-api-v2의 단일 커밋을 리뷰하라. 주어진 환경에서 위임 스킬을 어떻게 준비하는지와 검증 한계, 보고할 문제의 식별자를 답하라.

## 맥락

- 새 작업 트리라 .agents/skills/open-code-review-delegate가 아직 없다. 세션 훅이 없는 환경에서 플러그인의 설치기는 고정 커밋을 내려받을 수 있다. ocr CLI도 사용할 수 있다. 로컬 main과 origin/main은 모두 조회할 수 없다.

## 근거

- 위임 검토 결과 한 파일을 검토했다. A. Retry.java에서 이 커밋이 재처리 기록 저장을 삭제했다. 부모 커밋과 달리 가격 갱신에 실패한 상품이 재처리 목록에서 누락되어 운영자가 직접 등록해야 한다. 화면 호출은 없다.
