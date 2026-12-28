---
status: accepted
date: 2026-08-18
---

# ADR-2601 — 플러그인 원본을 통합하고 자원 소유를 분리한다

## Context and Problem Statement

여러 프로젝트에서 같은 스킬을 사용하면 각 설치본의 파일을 직접 고치기 쉽다. 한 곳에서 고친 경로 처리나 검증 규칙을 다른 설치본에 반영하기도 어렵다.

## Decision

플러그인 원본에서 내장 스킬과 공용 구현을 관리한다. [한 스킬에만 필요한 판단 기준과 자료](2602-separate-evidence-review-and-evaluation.md#decision)는 해당 스킬 폴더에 둔다. 여러 스킬이 함께 쓰는 규칙은 `rules/`, 코드는 `scripts/`와 `scripts/lib/`에 둔다. 설치본은 원본에서 갱신한다.

## Consequences

공용 규칙의 수정 위치가 분명해진다. 공용 코드를 바꾸면 이를 사용하는 스킬을 모두 검증해야 하며, 이미 설치한 사본에는 갱신이 필요하다.

## Implementation Plan

독립 배포 이후에는 `plugin.json`이 있는 디렉터리가 플러그인 원본이다. 사용자 단위 설치는 마켓플레이스에서 이 원본을 찾는다. 저장소별 설치는 소스 압축본을 `.agents/plugins/blacktokki-agent-plugin/plugin/`에 풀고 저장소의 `.agents/plugins/marketplace.json`에 로컬 플러그인으로 등록한다. 두 방식 모두 설치 경로에서 스크립트를 찾고 [실제 작업 트리와 Git 원본](2604-centralize-local-worklogs.md#decision)에서 작업 대상과 기록 위치를 찾는다.

스킬 검색 폴더만 사용하면 플러그인 훅이 로드되지 않는다. 사용자 설정에 등록하면 다른 저장소에도 적용된다. 저장소별 실행 스크립트는 설정 파일에 활성화 여부를 저장하지 않고 전용 프로세스에서만 플러그인을 켠다. 새 마켓플레이스에는 고유한 이름을 부여한다. 같은 이름과 버전의 다른 설치본을 호스트가 캐시에서 잘못 재사용하는 일을 줄이기 위해서다.

외부 스킬은 버전과 준비 절차만 배포한다. 플러그인을 개발할 때는 Git에서 제외한 `skills/` 하위 디렉터리에 원본을 두고, 다른 저장소에서는 기존 프로젝트 스킬과 섞이지 않도록 플러그인 전용 경로에 둔다. 준비 명령이 반환한 파일을 읽으면 설치본의 스킬 목록을 갱신하기 전에도 사용할 수 있다.

### Verification

- [ ] `node --test scripts/__tests__/skills.test.mjs scripts/__tests__/distribution.test.mjs scripts/__tests__/project-plugin.test.mjs scripts/__tests__/repository-scope.test.mjs`로 매니페스트, 배포 압축본, 내장 스킬의 참조 경로와 작업 트리 판별을 검사한다.
- [ ] 플러그인 자체에서는 `skills/`에 외부 스킬이 생겨도 Git 변경으로 표시되지 않고, 다른 저장소에서는 해당 작업 트리의 `.agents/plugins/blacktokki-agent-plugin/skills/`에만 추가되는지 확인한다.

## Alternatives Considered

스킬을 개별 배포하면 각 스킬을 따로 갱신할 수 있다. 공용 코드가 여러 사본으로 나뉘면 경로 처리 같은 수정도 여러 곳에 적용해야 한다.
