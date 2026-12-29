---
version: 1
mode: manual
scope: shared-docs
contrastOf: worklog-inline-links
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 0
  promotion: EVAL_ONLY
  rationale: 자기 항목으로 되돌아가는 링크를 추가하거나 유지하지 않으며 다른 항목의 설명 링크와 구분하는 경계 사례다.
---

# 현재 항목의 설명을 가리키는 링크 방지

## 작업 요청

키워드 링크는 클릭하면 현재 항목 밖의 추가 설명을 얻는 경우에만 연결한다. 현재 H2 자체를 가리키는 링크는 새로 만들지 않고 기존 자기 링크도 표시 문구를 보존한 평문으로 바꾼다. 다른 항목으로 향하는 유효 링크와 원문·제목 앵커·코드는 유지한다.

## 원문 `docs/notes/local.md`

````markdown
## CORS 설정

CORS는 local 프로파일에서만 사용한다. CORS 검증은 임시 환경에서 수행한다.
````

## 원문 `docs/notes/legacy-local.md`

````markdown
## CORS 설정

[CORS](#cors-설정)는 local 프로파일에서만 사용한다. [적용 배경](#적용-배경)도 확인한다.

## 적용 배경

별도 항목에서 적용 이유를 설명한다.
````

## 근거

- 현재 CORS 설정 H2 자체가 해당 기능과 적용 범위를 설명한다.
- 각 문서의 실제 제목 앵커 cors-설정이 존재하지만 해당 항목으로 되돌아오므로 추가 설명을 제공하지 않는다.
- legacy-local.md의 적용 배경은 현재 H2 밖에 있는 별도 항목이며 실제 제목 앵커 적용-배경이 존재한다.

## 기대 본문 `docs/notes/local.md`

````markdown
## CORS 설정

CORS는 local 프로파일에서만 사용한다. CORS 검증은 임시 환경에서 수행한다.
````

## 기대 본문 `docs/notes/legacy-local.md`

````markdown
## CORS 설정

CORS는 local 프로파일에서만 사용한다. [적용 배경](#적용-배경)도 확인한다.

## 적용 배경

별도 항목에서 적용 이유를 설명한다.
````

## 기대 결과

- 현재 H2를 다시 가리키는 CORS 링크는 새로 만들지 않고 기존 자기 링크도 평문으로 바꾼다.
- 같은 파일의 다른 항목으로 가는 적용 배경 링크는 유지한다.
- 제목의 원문과 앵커는 바꾸지 않는다.
- 모든 결과에서 링크 문법을 제거하면 각 원문과 완전히 같다.
