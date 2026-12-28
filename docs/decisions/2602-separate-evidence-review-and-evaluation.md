---
status: accepted
date: 2026-11-26
---

# ADR-2602 — 근거 기반 검토와 결정적 평가를 분리한다

## Context and Problem Statement

구현을 검토할 때 필요한 자료를 못 읽은 상황과 자료를 검토해 결함을 확인한 상황은 다음 조치가 다르다. 출력의 형식만 검사하면 두 상황을 올바르게 구별했는지 알 수 없다.

## Decision

스킬은 소스·테스트와 요청 범위를 대조하고 근거가 부족한 부분을 밝힌다. 구현 가능성 판단과 사용자의 구현 승인을 구분한다. 경로 경계나 입력 형식처럼 반복해서 판별할 수 있는 조건은 [공용 또는 스킬 전용 코드](2601-centralize-plugin-source.md#decision)로 검사한다.

## Consequences

자동 검사가 통과해도 판단의 정확성은 별도로 확인해야 한다. 같은 입력을 다시 검토할 수 있게 가상 사례와 기대 결과를 분리한다.

## Implementation Plan

반복해서 확인한 판단 오류는 `evals/`의 사례로 재현한다. 공개 입력과 응답 형식을 제공하고 외부에서 작성한 후보를 평가한다. 플러그인에서 평가 모델을 직접 실행하지 않는다.

### Verification

- [ ] `node scripts/evaluate-harness.mjs check`로 입력 구조와 채점 기준을 확인한다.
- [ ] 의미 변경은 기대값을 가린 사례로 [응답과 근거](2603-answer-workflows-in-chat.md#decision)를 직접 검토한다.

## Alternatives Considered

문구 일치만 검사하면 같은 의미의 다른 표현을 거부하는 반면 근거 없는 결론을 놓칠 수 있다. 모든 검사를 사람에게 맡기면 파일 경계나 형식 오류의 재발을 일관되게 확인하기 어렵다.
