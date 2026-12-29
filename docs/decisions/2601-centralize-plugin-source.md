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

`plugin.json`이 있는 디렉터리가 플러그인 원본이다. 사용자 프로필에 한 번 설치하면 개발 원본과 다른 저장소에서 같은 설치본을 사용한다. 프로젝트 마켓플레이스 등록만으로는 일반 새 세션에서 플러그인이 활성화되지 않았고, 내장 스킬을 개별 연결하면 스킬이 중복 표시될 수 있었다. 내장 스킬과 작업 기록용 로컬 MCP 서버는 사용자 설치본에서 함께 로드한다. 원본 변경은 격리한 임시 홈에서 검증한다.

외부 스킬은 버전과 준비 절차만 배포한다. 첫 사용 시 `npx skills add`로 고정 커밋을 확인하고 작업 트리의 `.agents/skills/`에 누락된 스킬을 설치한다. Git 관리 밖의 상위 폴더에서 세션을 시작한 경우 그 아래의 저장소는 외부 스킬을 공유한다. [작업 기록](2604-centralize-local-worklogs.md#decision)은 세션의 작업공간에 보존한다.

### Verification

- [ ] `node --test scripts/__tests__/skills.test.mjs scripts/__tests__/distribution.test.mjs scripts/__tests__/project-skills.test.mjs scripts/__tests__/repository-scope.test.mjs`로 매니페스트, 배포 압축본, 내장 스킬의 참조 경로와 작업 트리 판별을 검사한다.
- [ ] 개발 원본과 다른 저장소에서 외부 스킬이 현재 작업 트리의 `.agents/skills/`에 있고 Git에서 제외되며 편집과 다른 스킬을 유지하는지 확인한다. 공유 워크스페이스에서는 하위 저장소에 중복 설치되지 않는지 검사한다.

## Alternatives Considered

스킬을 개별 배포하면 각 스킬을 따로 갱신할 수 있다. 공용 코드가 여러 사본으로 나뉘면 경로 처리 같은 수정도 여러 곳에 적용해야 한다.
