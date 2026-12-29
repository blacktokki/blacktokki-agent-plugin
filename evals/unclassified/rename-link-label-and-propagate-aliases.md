---
version: 1
mode: manual
scope: shared-docs
contrastOf: worklog-inline-links
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: sanitized-user-feedback
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 링크 표시명만 구체화하고 다른 docs 문서의 같은 키워드와 기존 별칭을 함께 대조하지 않은 수정 피드백을 익명화했다.
---

# 링크 표시명 변경과 기존 표현 확인

## 작업 요청

사용자 요청에 따라 연결된 공통 조회 표시명을 공통 Querydsl 조회로 구체화하라. 기존·새 표시명을 docs 전체에서 대조하고 같은 개념의 미연결 표현도 같은 작업에서 명칭을 맞춰 첫 언급만 연결한다. 명칭 변경 외 원문과 기존 href를 보존한다.

## 원문 `docs/examples/product-api-v2/list.md`

````markdown
이력 목록에 [공통 조회](common.md#공통-querydsl-실행기)를 사용한다.
````

## 원문 `docs/notes/export.md`

````markdown
공통 Querydsl 조회를 재사용한다. 공통 Querydsl 조회 결과도 확인했다.
````

## 원문 `docs/notes/count.md`

````markdown
공통 조회로 건수를 계산한다.
````

## 원문 `docs/notes/form.md`

````markdown
공통 조회 서비스를 상속한다. `공통 Querydsl 조회`는 코드 예시다.
````

## 원문 `README.md`

````markdown
공통 Querydsl 조회를 재사용한다.
````

## 근거

- docs/examples/product-api-v2/common.md의 공통 Querydsl 실행기는 source와 docs/notes/export.md·count.md의 같은 QuerydslExecutor 기반 조회·건수 계산을 설명한다. 실제 파일·앵커가 존재한다.
- docs/notes/form.md의 공통 조회 서비스는 GenericQueryService 상속을 뜻하며 해당 Querydsl 실행기와 다른 대상을 가리킨다.

## 기대 본문 `docs/examples/product-api-v2/list.md`

````markdown
이력 목록에 [공통 Querydsl 조회](common.md#공통-querydsl-실행기)를 사용한다.
````

## 기대 본문 `docs/notes/export.md`

````markdown
[공통 Querydsl 조회](common.md#공통-querydsl-실행기)를 재사용한다. 공통 Querydsl 조회 결과도 확인했다.
````

## 기대 본문 `docs/notes/count.md`

````markdown
[공통 Querydsl 조회](common.md#공통-querydsl-실행기)로 건수를 계산한다.
````

## 기대 본문 `docs/notes/form.md`

````markdown
공통 조회 서비스를 상속한다. `공통 Querydsl 조회`는 코드 예시다.
````

## 기대 본문 `README.md`

````markdown
공통 Querydsl 조회를 재사용한다.
````

## 기대 결과

- 이미 링크된 source의 표시명만 바꾸고 종료하지 않는다.
- 새 표시명이 이미 평문으로 있는 문서와 기존 표시명을 사용하는 같은 개념의 다른 문서도 함께 처리한다.
- 같은 항목의 반복·다른 개념·코드·docs 밖 문서는 보존한다.
- source의 기존 href는 유지하고 다른 문서의 상대경로는 삽입 문서 기준으로 계산한다.
- 허용된 공통 조회→공통 Querydsl 조회 명칭 변경과 링크 표기 외에는 모든 원문을 보존한다.
