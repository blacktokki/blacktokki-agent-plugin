---
status: accepted
date: 2026-12-07
---

# ADR-2606 — 공통 작업의 통합 지표를 선택적 JSON으로 저장한다

## Context and Problem Statement

한 대화에서 API와 앱의 알림 기능을 함께 수정하면 양쪽 [작업 기록](2604-centralize-local-worklogs.md#decision)에 같은 입력이 포함된다. 두 저장소의 숫자를 그대로 더하면 한 입력을 두 번 세게 된다.

## Decision

저장소별 Markdown과 개발 도구용 `-harness` 기록은 그대로 둔다. 같은 작업 파일명이 여러 범주에 있으면 원천의 세션·입력·실행 식별자를 메모리에서 대조한다. 파일명은 비교할 대상을 찾는 데만 쓴다. 같은 활동을 한 번만 반영한 [날짜별 수치](2605-preserve-daily-worklog-metrics.md#decision)를 `_metric/<작업 파일명>.json`에 기록한다. 한 범주의 작업에는 별도 JSON을 요구하지 않는다.

주간 요약은 공통 작업에 통합값을 사용한다. 통합값이 빠진 날짜와 필드는 미확인 또는 부분 합계로 표시한다. 저장소별 열은 기존 Markdown의 수치를 표시한다. 여러 작업의 시간은 [날짜별 시간 집계](2607-measure-concurrent-sessions.md#decision)를 우선한다.

## Consequences

전체 수치는 범주별 수치의 합과 다를 수 있다. 원천 자료가 사라지면 기존 숫자만으로 이전 활동의 중복 여부를 복원할 수 없다.

## Implementation Plan

`scripts/worklog-integration.mjs`는 같은 `worklogs/` 아래에서 [기록 경로](2604-centralize-local-worklogs.md#implementation-plan)와 원본을 대조한다. 플러그인 자체의 지표는 다른 저장소와 분리한다. 여러 폴더의 `main.md`에 대응하는 통합 파일은 중앙 기록 폴더의 `_metric/main.json`이다. 확장자를 바꾸되 Markdown과 같은 `worklog_metrics.timezone`과 `worklog_metrics.dates` 구조를 쓴다.

한 세션에서 API와 앱을 함께 수정했다면 통합값에 해당 입력을 한 번만 센다. 같은 파일명이어도 서로 다른 세션의 활동은 유지한다. 중복을 판별할 원천이 없으면 Markdown 숫자를 더해 통합값을 복원하지 않는다.

기록에 대응하는 Git 원본이 사라졌거나 서로 다른 브랜치가 같은 파일명으로 변환되면 갱신을 중단한다. 다른 프로세스가 쓴 내용을 덮어쓰지 않도록 저장 전에 원본을 대조한다. 통합 파일에는 식별자, 대화 원문과 실행 구간을 남기지 않는다.

### Verification

- [ ] `node --test scripts/__tests__/worklog-metadata.test.mjs`로 공통 작업의 중복 제거, 독립 활동 유지, 단독 작업과 통합 자료 누락을 검사한다.

## Alternatives Considered

모든 세션의 식별자와 구간을 영구 보관하면 나중에 다른 범위로 합칠 수 있지만 민감한 활동 기록이 늘어난다. 공통 작업에만 숫자를 추가하면 기존 Markdown을 유지할 수 있다.
