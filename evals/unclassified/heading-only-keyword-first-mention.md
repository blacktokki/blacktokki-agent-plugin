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
  rationale: 제목에만 등장하는 키워드도 첫 언급 연결 대상이라는 사용자 기준을 확인한다.
---

# 제목에만 등장하는 키워드 연결

## 작업 요청

docs 기존 제목과 본문을 문서 순서로 확인해 키워드별 첫 언급만 연결하라. 제목에만 있는 키워드도 포함하고 원문과 제목 앵커를 유지한다.

## 원문 `docs/examples/product-api-v2/feature__history.md`

````markdown
## 2026-01-02 이력 컨트롤러의 공통 조회 상속

HistoryController는 ReadOnlyController를 상속하고 QueryService를 주입한다.
````

## 근거

- docs/examples/product-api-v2/feature__statistics.md의 2026-01-03 통계 공통 조회 컨트롤러 적용: ReadOnlyController 상속과 부모 QueryService 주입을 설명한다.
- docs/examples/product-api-v2/feature__query.md의 2026-01-01 Querydsl 실행기 적용: DAO 조회 조건 공통화만 다룬다.

## 기대 본문 `docs/examples/product-api-v2/feature__history.md`

````markdown
## 2026-01-02 이력 컨트롤러의 [공통 조회](feature__statistics.md#2026-01-03-통계-공통-조회-컨트롤러-적용) 상속

HistoryController는 ReadOnlyController를 상속하고 QueryService를 주입한다.
````

## 기대 결과

- 제목에만 있는 첫 언급을 제목이라는 이유로 제외하지 않는다.
- 같은 컨트롤러 상속과 QueryService 주입을 설명하는 문서로 연결한다.
- DAO 실행기는 단어가 같아도 다른 계층이므로 선택하지 않는다.
- 링크를 제거한 제목·본문과 자동 제목 앵커가 source와 같다.
- 기존 링크를 보존하고 같은 항목의 후속 언급은 추가 연결하지 않는다.
