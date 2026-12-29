---
version: 1
mode: manual
scope: shared-docs
contrastOf: worklog-inline-links
guardedFailureClass: USER_PREFERENCE_CHANGE
feedback:
  origin: sanitized-user-feedback
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: docs/examples에 한정했던 해석을 플러그인 docs 전체로 바로잡는 명시적 범위 사례다.
---

# 설계 결정과 일반 문서까지 연결 범위 확장

## 작업 요청

Markdown 링크의 삽입·목적지는 project-tools/docs/** 전체다. 예시 폴더에 한정하지 않고 ADR·일반 문서와 일반 제목 또는 문서 전체를 연결한다. 기존 원문은 유지한다.

## 원문 `project-tools/docs/decisions/2607-workflow.md`

````markdown
중앙 작업 기록과 과거 지표 보존 원칙을 따른다.
````

## 근거

- project-tools/docs/decisions/2604-records.md의 Decision 제목: 중앙 작업 기록의 저장 원본과 로컬 보존을 설명한다.
- project-tools/docs/decisions/2605-metrics.md 전체: 과거의 유효 지표를 보존하는 원칙을 설명한다.
- project-tools/docs/examples/product-api-v2/feature__metrics.md의 2026-01-03 지표 파일명 수정: 파일명만 변경했다.

## 기대 본문 `project-tools/docs/decisions/2607-workflow.md`

````markdown
[중앙 작업 기록](2604-records.md#decision)과 [과거 지표 보존 원칙](2605-metrics.md)을 따른다.
````

## 기대 결과

- 예시 폴더 밖의 ADR 본문에도 링크를 추가한다.
- 일반 제목 앵커와 앵커 없는 문서 전체 링크를 모두 허용한다.
- 삽입 문서와 목적지는 플러그인 원본 docs/** 안에 있다.
- 단어가 같다는 이유로 파일명 수정 기록을 고르지 않는다.
- 링크를 제거하면 source와 완전히 같다.
