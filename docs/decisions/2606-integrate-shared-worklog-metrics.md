---
status: accepted
date: 2026-12-07
---

# ADR-2606 — 작업공간의 브랜치별 통합 지표를 저장한다

## Context and Problem Statement

한 대화에서 API와 앱의 알림 기능을 함께 수정하면 양쪽 [작업 기록](2604-centralize-local-worklogs.md#decision)에 같은 입력이 포함된다. 두 저장소의 숫자를 그대로 더하면 한 입력을 두 번 세게 된다.

## Decision

같은 작업공간의 저장소별 Markdown에는 [개별 수치](2605-preserve-daily-worklog-metrics.md#decision)를 기록한다. 지표 갱신 시 저장소가 하나여도 `data/metric/<브랜치>.json`을 작성한다. 같은 날짜의 같은 브랜치에서 세션·입력·질문 문항·실행 구간을 메모리에서 대조해 중복을 한 번만 반영한다. 같은 브랜치라도 별개의 입력과 작업 시간은 유지한다.

주간 요약에서 저장소별 열은 Markdown의 YAML을 사용한다. 날짜별 전체와 기간 합계는 요청 범위에 맞는 통합값을 우선한다. 여러 브랜치에 걸친 수치는 [날짜별 전체 집계](2607-measure-concurrent-sessions.md#decision)를 사용한다.

## Consequences

전체 수치는 저장소별 수치의 합과 다를 수 있다. 원천 자료가 사라지면 개별 수치만으로 여러 저장소의 중복을 복원할 수 없다. 작업공간 일부만 요약하면 저장된 통합 범위를 확인하고 중복 가능성을 표시한다.

## Implementation Plan

`scripts/worklog-integration.mjs`는 [기록 경로](2604-centralize-local-worklogs.md#implementation-plan) 아래 실제 기록이 있는 저장소만 원본과 대조한다. 작업공간 자체와 바로 아래 원본은 자동 확인하고 나머지는 `--repo`로 지정한다. `repo-a/main.md`와 `repo-b/main.md`는 `data/metric/main.json` 한 파일을 공유한다.

`worklog_metrics.dates`에 날짜별 수치를, `repositories`에 같은 날짜의 저장소명 목록을 둔다. 날짜별 대상이 달라지면 예전 통합 수치를 새 범위의 확정치로 사용하지 않는다. 저장소 여러 곳의 통합 수치로 개별 Markdown을 복구하지 않는다.

기록에 대응하는 Git 원본을 확인할 수 없거나 명시한 원본 이름이 중복되거나 서로 다른 브랜치가 같은 파일명으로 변환되면 갱신을 중단한다. 저장 전에 원본을 대조한다. 통합 파일에는 원천 세션과 입력의 식별자, 대화 원문과 실행 구간을 남기지 않는다.

### Verification

- [ ] `node --test scripts/__tests__/worklog-metadata.test.mjs`로 공통 작업의 중복 제거, 독립 활동 유지, 단독 작업과 통합 자료 누락을 검사한다.

## Alternatives Considered

원천 식별자와 구간을 장기 보관하면 나중에 다른 범위로 합칠 수 있지만 민감한 활동 기록이 늘어난다. 지금은 지표를 갱신할 때 필요한 범위로 집계해 보관한다.
