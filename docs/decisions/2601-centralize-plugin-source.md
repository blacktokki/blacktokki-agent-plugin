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

독립 배포 이후에는 `plugin.json`이 있는 디렉터리가 플러그인 원본이다. 사용자 단위 설치는 마켓플레이스에서 이 원본을 찾는다. 저장소별 설치는 `.agents/plugins/blacktokki-agent-plugin/`에 소스 압축본을 풀고 `.agents/plugins/marketplace.json`에 등록한다. 개발 원본은 루트를 사용한다. 외부 스킬은 실제 작업 트리에 설치하고 [작업 기록](2604-centralize-local-worklogs.md#decision)은 현재 워크스페이스에 둔다.

저장소별 설치 시 프로젝트의 `.agents/skills/`에 내장 스킬 폴더 세 개를 개별 연결한다. 일반 세션은 이 경로에서 스킬을 발견하고 원본 경로를 따라 참조 자료와 공용 스크립트를 읽는다. 이 연결만으로는 플러그인 훅이 로드되지 않는다. 사용자 설정에 등록하면 다른 저장소에도 적용된다. 저장소별 실행 스크립트는 설정 파일에 활성화 여부를 저장하지 않고 전용 프로세스에서만 플러그인을 켠다. 새 마켓플레이스에는 고유한 이름을 부여한다. 같은 이름과 버전의 다른 설치본을 호스트가 캐시에서 잘못 재사용하는 일을 줄이기 위해서다.

외부 스킬은 버전과 준비 절차만 배포한다. `npx skills add`로 고정 커밋을 임시 폴더에 설치하고 검증한 스킬을 현재 작업 트리의 `.agents/skills/`에 둔다. 여러 저장소를 담은 Git 관리 밖의 폴더에 플러그인을 등록하고 세션을 열면 그 폴더의 `.agents/skills/`를 공유한다. 독립 호출과 준비 명령이 반환한 파일을 통한 즉시 참조를 지원한다. 설치와 실행 시에는 임시 마켓플레이스에 내장 스킬 세 개와 실행에 필요한 파일만 복사한다. 작업 기록과 프로젝트 스킬을 호스트 캐시에 복사하지 않기 위해서다.

### Verification

- [ ] `node --test scripts/__tests__/skills.test.mjs scripts/__tests__/distribution.test.mjs scripts/__tests__/project-plugin.test.mjs scripts/__tests__/project-skills.test.mjs scripts/__tests__/repository-scope.test.mjs`로 매니페스트, 배포 압축본, 내장 스킬의 참조 경로와 작업 트리 판별을 검사한다.
- [ ] 개발 원본, 사용자 단위, 저장소별 설치에서 외부 스킬이 현재 작업 트리의 `.agents/skills/`에 있고 Git에서 제외되며 편집과 다른 스킬을 유지하는지 확인한다. 공유 워크스페이스에서는 하위 저장소에 중복 설치되지 않는지 검사한다.

## Alternatives Considered

스킬을 개별 배포하면 각 스킬을 따로 갱신할 수 있다. 공용 코드가 여러 사본으로 나뉘면 경로 처리 같은 수정도 여러 곳에 적용해야 한다.
