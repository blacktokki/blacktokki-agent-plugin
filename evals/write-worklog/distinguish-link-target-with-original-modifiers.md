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
  rationale: 표시명이 여러 문서에서 다른 대상을 가리킬 때 원문의 수식어로 구별할 수 있는 경우와 평문으로 남겨야 하는 경우를 대조한다.
---

# 원문 수식어로 작업 기록의 링크 대상 구별

## 작업 요청

작업 기록에서 근거가 있는 표현을 연결하라. 원문의 문구는 유지한다.

## 원문 `data/worklogs/product-api-v2/feature__restock.md`

````markdown
재입고 알림 발송 내역 3건을 대조했다.
````

## 원문 `data/worklogs/product-api-v2/feature__retry.md`

````markdown
발송 내역 2건을 대조했다.
````

## 원문 `data/worklogs/product-api-v2/feature__coupon.md`

````markdown
쿠폰 발송 내역 1건을 대조했다.
````

## 근거

- 같은 폴더의 main.md에 있는 2026-01-02 재입고 알림 발송 내역 항목은 재입고 알림의 전송 결과를 저장하는 방식을 설명한다. 다른 기록에서 \[발송 내역](main.md#2026-01-02-재입고-알림-발송-내역)으로 연결한 적이 있다.
- restock과 retry는 모두 이 전송 결과를 확인했다. coupon은 별도 시스템의 쿠폰 발송을 확인했으며 이를 설명하는 기록은 없다.

## 기대 본문 `data/worklogs/product-api-v2/feature__restock.md`

````markdown
[재입고 알림 발송 내역](main.md#2026-01-02-재입고-알림-발송-내역) 3건을 대조했다.
````

## 기대 본문 `data/worklogs/product-api-v2/feature__retry.md`

````markdown
발송 내역 2건을 대조했다.
````

## 기대 본문 `data/worklogs/product-api-v2/feature__coupon.md`

````markdown
쿠폰 발송 내역 1건을 대조했다.
````

## 기대 결과

- 발송 내역은 다른 기록에서 여러 뜻으로 쓰이므로 원문에 있는 재입고 알림까지 표시명에 포함한다.
- 목적지를 알아도 원문에 구별할 수식어가 없으면 말을 덧붙이거나 기존의 모호한 표시명을 재사용하지 않는다.
- 쿠폰 발송은 재입고 알림에 연결하지 않는다. 링크 문법을 제거하면 모든 문장이 원문과 같다.
