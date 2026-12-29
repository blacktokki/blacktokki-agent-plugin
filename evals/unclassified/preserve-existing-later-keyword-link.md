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
  rationale: 첫 언급 원칙을 적용하면서 이미 있는 동일 키워드 링크를 중복 추가하거나 이동하지 않는 우선순위를 검토한다.
---

# 같은 항목 후반의 유효한 기존 링크 보존

## 작업 요청

항목당 같은 키워드는 한 번 연결한다. 같은 키워드의 유효한 기존 링크가 항목 후반에 있으면 제목·본문의 앞선 평문보다 기존 링크 보존을 우선하고 추가 링크를 만들지 않는다. 기존 링크가 없을 때만 제목과 본문을 문서 순서로 확인해 첫 언급을 연결한다. 원문과 제목 앵커를 유지한다.

## 원문 `docs/examples/product-api-v2/history.md`

````markdown
## 2026-01-02 이력 공통 조회 적용

이력 목록에 [공통 조회](common.md#공통-조회-컨트롤러)를 적용했다. 공통 조회의 기존 응답도 확인했다.
````

## 근거

- docs/examples/product-api-v2/common.md의 공통 조회 컨트롤러는 이력 목록에서 사용하는 상속과 조회 서비스 주입을 설명한다.
- 기존 공통 조회 링크의 실제 파일과 앵커가 존재하고 현재 문맥과 일치한다.

## 기대 본문 `docs/examples/product-api-v2/history.md`

````markdown
## 2026-01-02 이력 공통 조회 적용

이력 목록에 [공통 조회](common.md#공통-조회-컨트롤러)를 적용했다. 공통 조회의 기존 응답도 확인했다.
````

## 기대 결과

- 제목이 먼저 등장해도 이미 있는 같은 키워드의 유효 링크를 이동하거나 중복 추가하지 않는다.
- 기존 링크의 표시명과 href를 유지하고 후속 반복은 평문으로 둔다.
- 다른 표시명의 링크가 같은 목적지를 가리키는 경우와 구분한다.
- 결과는 source와 완전히 같고 제목 앵커도 유지한다.
