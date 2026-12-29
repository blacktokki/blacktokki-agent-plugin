# Blacktokki Agent Plugin

Codex에서 Git 저장소를 열고 구현 방안을 비교하거나, 변경한 코드를 리뷰하거나, 한 주의 작업을 정리할 수 있습니다. 원하는 스킬 하나만 골라 요청하세요. 결과는 채팅으로 받습니다. 소스 수정을 요청하면 에이전트가 변경 사항과 검증 결과를 브랜치별 작업 기록에 남길 수 있습니다.

| 하고 싶은 일 | 사용할 스킬 | 받을 수 있는 답변 |
| --- | --- | --- |
| 구현 전에 대안 비교하기 | `$review-work-approach` | 기존 코드를 재사용할 수 있는지, 각 방법에 어떤 위험이 있는지 |
| 변경한 코드에서 문제 찾기 | `$open-code-review-custom` | 새로 생기거나 악화된 문제, 재현 조건과 영향 |
| 이번 주 작업 공유하기 | `$make-weekly-summary` | 주요 변경, 날짜별 진행 상황, 검증 결과와 다음 작업 |

[설치](#사용자-단위-설치) · [사용 예시](#일반적인-작업-흐름) · [프로젝트에 생기는 파일](#프로젝트에-생기는-파일) · [문제 해결](#문제-해결) · [플러그인 개발](#플러그인-개발)

## 빠른 시작

### 최소 요구사항

- Agent Plugins 1.0을 지원하는 Codex
- Git과 Node.js 24(`npx` 포함)

### 사용자 단위 설치

```sh
npx plugins add blacktokki/blacktokki-agent-plugin --target codex
```

[설치 도구](https://github.com/vercel-labs/plugins)가 사용자 설정에 `blacktokki-agent-plugin@blacktokki`를 등록합니다. 마켓플레이스 표시 이름은 `Blacktokki`입니다. Codex를 다시 시작하면 같은 사용자 프로필로 여는 모든 프로젝트의 일반 세션에서 내장 스킬 세 개와 작업 기록용 로컬 MCP 서버를 사용할 수 있습니다. 프로젝트에 플러그인을 복사하거나 설정 파일과 스킬 링크를 만들 필요가 없습니다.

### 첫 요청

플러그인을 활성화한 세션에서 `$`를 입력하고 `Blacktokki`를 검색하면 **Blacktokki 작업 방안 검토**, **Blacktokki 코드 리뷰(OCR)**, **Blacktokki 주간 요약**을 찾을 수 있습니다. 호출 이름으로 다음과 같이 요청할 수도 있습니다.

> `$review-work-approach` 이 저장소에 새 기능을 추가한다면 어떤 테스트를 재사용할 수 있을까? 코드는 수정하지 말고 예를 들어 줘.

코드 리뷰를 사용할 때는 [Open Code Review](https://github.com/alibaba/open-code-review)의 `ocr` CLI를 설치하고 `ocr --version`으로 확인하세요.

내장 스킬을 처음 사용할 때 [외부 스킬 4개](#프로젝트에-생기는-파일)를 준비하므로 npm과 GitHub 연결, 프로젝트 쓰기 권한이 필요합니다. 설치 또는 세션 시작 시에는 내려받지 않습니다.

### 일반 소스 수정도 작업 기록에 남기기

예를 들어 “검색 결과가 비었을 때 안내 문구를 표시하고 테스트를 추가해 줘”라고 요청하면 에이전트가 소스와 테스트를 수정한 뒤 해당 브랜치의 기록에 결과를 추가합니다. 별도 스킬 호출이나 프로젝트 `AGENTS.md`가 필요하지 않습니다.

플러그인을 켜면 로컬 MCP 서버 `write-worklog`가 에이전트에 작성 절차를 안내합니다. 에이전트가 직접 수정한 파일과 검증 결과를 Markdown에 적습니다. 서버는 두 가지 읽기 전용 도구를 제공합니다.

| 도구 | 역할 |
| --- | --- |
| `worklog_path` | 수정한 저장소의 현재 브랜치와 기록 경로, 새 파일 제목과 항목 양식을 알려 줍니다. 폴더와 해당 브랜치의 Markdown·JSON 파일이 모두 Git에서 제외됐는지 생성 전에도 확인합니다. 제외되지 않은 경로나 이미 추적 중인 파일이 있으면 해당 폴더를 `unprotectedPaths`에 표시합니다. |
| `worklog_check` | 기록의 제목, 날짜, 필수 항목, 민감정보와 문서 링크를 검사하고 미커밋 소스 파일이 기록에서 빠졌는지 확인합니다. |

미커밋 소스가 없어도 `worklog_check`는 기록 자체를 검사합니다. 기록이 없거나 잘못된 경우 오류를 반환합니다.

단순 질의, 읽기 전용 검토와 `detached HEAD`에서는 새 기록을 요구하지 않습니다. 검사는 에이전트가 호출할 때 실행됩니다. 누락이 있어도 세션 종료를 차단하지 않습니다. 같은 브랜치의 이전 기록이나 다른 사람이 남긴 미커밋 변경도 대조 대상이므로 검사 결과만으로 이번 요청의 변경 주체까지 판단할 수는 없습니다.

## 일반적인 작업 흐름

### 내장 스킬과 외부 스킬이 함께 동작하는 과정

실선은 직접 요청하는 작업, 점선은 요청을 처리할 때 함께 진행할 수 있는 단계입니다. 일반 사각형은 스킬이고 `(외부)`는 별도로 내려받는 스킬입니다. 양옆에 세로선이 있는 사각형은 로컬 MCP 서버 [`write-worklog`](#일반-소스-수정도-작업-기록에-남기기)를 이용한 기록 절차입니다. 원통은 자료와 기록을 나타냅니다.

```mermaid
---
config:
  htmlLabels: false
  flowchart:
    wrappingWidth: 320
    nodeSpacing: 24
---
flowchart TB
    git[("Git·소스·테스트")]
    git --> approach["review-work-approach"]
    approach -.-> design["(외부) software-architecture"]
    approach -.-> adr["(외부) adr-skill"]
    approach --> implementation(["사용자가 요청한 소스 수정"])
    implementation -.-> adr
    adr --> decisions[("아키텍처 의사 결정 기록")]
    implementation --> review["open-code-review-custom"]
    review -.-> delegate["(외부) open-code-review-delegate"]
    implementation -.-> worklog[["write-worklog"]]
    worklog -.-> logs[("작업 기록")]
    logs -.-> review
    review -.-> worklog
    relatedSources[("외부 연관 소스")] -.-> review
    logs -.-> weekly["make-weekly-summary"]
    decisions -.-> weekly
    git --> weekly
    git --> audit["(외부) harness-diagnostics"]
```

### 구현 방안 비교하기

> `$review-work-approach` 알림을 보낸 직후 서버가 멈추면 재시도할 때 같은 알림이 또 나갈까? 기존 발송 이력을 쓰는 방법과 중복 방지 키를 추가하는 방법을 비교해 줘.

현재 코드와 테스트에서 실패 상황을 어떻게 처리하는지 확인하고 두 방법의 장단점을 설명합니다. 검토만 요청하면 소스는 그대로 유지됩니다. 구현할 방법을 정했다면 이어서 수정할 범위를 알려 주세요. 설계 결정을 문서로 남기려면 아키텍처 의사 결정 기록(ADR) 작성을 요청할 수 있습니다.

### 변경한 코드 리뷰하기

> `$open-code-review-custom` 현재 브랜치를 기본 브랜치와 비교해서 같은 알림이 두 번 발송될 수 있는 경로가 새로 생겼는지 확인해 줘.

커밋하지 않은 변경, 특정 커밋, 브랜치 또는 PR을 지정할 수 있습니다. 기본 브랜치와 비교해 이번 변경으로 생긴 문제와 영향이 커진 문제를 재현 조건과 함께 알려 줍니다.

첫 리뷰에서 보고 기준과 함께 확인할 외부 연관 소스를 정합니다. 요청이나 프로젝트 지침, 기존 작업 기록으로 확인되지 않은 항목만 질문합니다. 예를 들어 “상품 가격 편집 화면을 리뷰할 때 상품 API와 할인 종료일을 처리하는 공용 날짜 라이브러리도 확인해 줘”라고 요청할 수 있습니다. 관련 저장소가 없으면 ‘없음’을 선택하세요.

기본값으로 확정한 항목은 현재 브랜치의 로컬 작업 기록에 남습니다. 같은 작업공간에서는 브랜치를 바꿔도 같은 Git 원본의 최근 결정을 사용합니다. “이번만 사용자 피해가 큰 문제만 보고해 줘”라고 하면 기존 기본값을 유지합니다. “앞으로 일반 기준으로 보고해 줘”라고 하면 보고 기준만 갱신합니다.

두 보고 기준 모두 외부 연관 소스를 읽어 동작이 달라지는지 확인합니다. 프론트엔드에서 요청 형식을 바꿨다면 서버가 그 값을 어떻게 처리하는지, 서버에서 응답을 바꿨다면 웹이나 앱이 그 값을 어떻게 쓰는지 살펴봅니다. 로컬 소스가 없으면 연결된 코드 검색을 이용합니다. 저장소별로 확인한 영향과 검증하지 못한 부분을 구분하고, 관련 저장소의 코드는 수정하지 않습니다.

### 한 주의 작업 정리하기

> `$make-weekly-summary` 지난 7일간 내가 변경한 내용을 요약해 줘. 아직 커밋하지 않은 작업과 배포가 확인된 작업을 구분해 줘.

기간을 생략하면 한국 시간으로 오늘을 포함한 최근 7일을 요약합니다. 여러 저장소를 함께 보려면 경로와 작성자를 알려 주세요. 작업 기록이 없어도 Git 이력으로 요약할 수 있습니다. 커밋만으로 배포 여부나 작업 시간을 추정하지 않습니다.

## 프로젝트에 생기는 파일

외부 스킬은 기본적으로 작업하는 저장소의 `.agents/skills/`에 설치됩니다. 여러 저장소를 담은 상위 폴더에서 세션을 열고 그 폴더가 Git 관리 밖에 있으면 하위 저장소들이 상위 폴더의 `.agents/skills/`를 공유합니다. 개별 저장소에서 세션을 열면 그 저장소의 외부 스킬을 사용합니다. 작업 기록은 기본적으로 대화를 시작한 워크스페이스별로 나뉩니다.

| 위치 | 용도 |
| --- | --- |
| `.agents/skills/<스킬명>` | 처음 사용할 때 누락된 외부 스킬만 내려받습니다. |
| `.agents/plugins/blacktokki-agent-plugin/data/worklogs/` | 워크스페이스 안에서 저장소와 브랜치별로 기록합니다. 두 저장소의 `main`에서 일하면 `repo-a/main.md`와 `repo-b/main.md`에 나뉩니다. `feature/login`의 파일명은 `feature__login.md`입니다. |
| `.agents/plugins/blacktokki-agent-plugin/data/metric/` | [지표 갱신](#세션-자료와-개인정보)을 요청하면 저장소별 Markdown 상단의 YAML을 갱신하고 같은 브랜치의 활동을 중복 제거해 `main.json`처럼 브랜치당 한 파일에 저장합니다. |
| `.gitignore` | 내장 스킬을 처음 사용할 때 외부 스킬 네 폴더, 작업 기록, 통합 지표와 임시 폴더에 필요한 제외 규칙을 추가합니다. 하위 작업공간의 상대 경로를 반영하며 연결된 작업 트리에서는 원본에도 기록과 지표의 기본 규칙을 추가합니다. 이미 추적 중인 파일은 계속 추적합니다. |

`.agents`나 그 아래 폴더가 별도 Git 저장소이면 스킬 준비 명령은 각 경로를 관리하는 가장 가까운 작업 트리의 `.gitignore`에 규칙을 추가합니다. 현재 작업공간의 기록이나 지표를 상위 저장소에서 이미 추적하는 경우도 검사합니다. 기록 보호에 실패하면 명령은 종료 코드 1과 함께 `errors`에 원인을 표시합니다. `skills`에 반환된 스킬은 계속 사용할 수 있습니다.

여러 워크스페이스에서 같은 저장소의 기록을 공유하려면 위 표의 `data/worklogs/<저장소명>` 폴더를 Git 원본 저장소 안의 같은 경로로 직접 연결하는 심볼릭 링크로 둘 수 있습니다. 두 곳에 이미 기록이 있다면 먼저 백업하고 내용을 합치세요. 링크를 통해 편집하면 원본 Markdown과 그 안의 지표가 함께 바뀝니다. `data/metric/`의 통합 지표는 각 워크스페이스에 남습니다. 상위 폴더, 개별 파일과 `data/metric/`에는 링크를 사용할 수 없습니다.

<details>
<summary>내려받는 외부 스킬과 출처</summary>

| 외부 스킬 | 역할 |
| --- | --- |
| [software-architecture](https://github.com/edhahn/agent-skills) | 모듈 경계나 기술 선택처럼 설계가 달라지는 대안을 비교합니다. |
| [adr-skill](https://github.com/skillrecordings/adr-skill) | 프로젝트의 기존 설계 결정을 확인하고 요청한 결정을 문서로 남깁니다. |
| [open-code-review-delegate](https://github.com/alibaba/open-code-review) | 에이전트가 `ocr`로 검토 범위와 규칙을 확인하도록 돕습니다. |
| [harness-diagnostics](https://github.com/junh0328/harness-diagnostics) | 프로젝트의 에이전트 지침과 개발 환경을 점검합니다. |

`npx skills add`로 [지정된 버전](rules/external-skills.json)을 설치합니다. 임시 폴더에서 원본과 커밋을 확인한 뒤 누락된 스킬만 복사하므로 프로젝트의 `skills-lock.json`과 기존 편집은 유지됩니다. 설치 중에 외부 스킬의 코드를 실행하지 않습니다.

</details>

### 세션 자료와 개인정보

작업 기록용 MCP는 로컬에서 표준 입출력으로 실행됩니다. 도구가 반환한 경로와 검사 결과는 에이전트 대화에 포함될 수 있습니다. 서버는 기록 본문을 작성하거나 대화 원문과 요청별 변경 정보를 저장하지 않습니다.

세션 시작과 주간 요약은 세션 데이터베이스를 열지 않습니다. 주간 요약은 저장된 지표만 사용합니다. 한 세션에서 두 저장소를 함께 수정했다면 두 저장소의 개별 수치를 더한 값이 통합 수치보다 클 수 있습니다. 통합 지표에 해당 날짜의 저장소 이름이 포함됩니다.

작업 시간과 입력량 집계를 별도로 요청하면 기본적으로 `~/.codex/`의 세션 자료를 로컬에서 읽습니다. Git 관리 대상인 작업 기록과 통합 지표 폴더가 제외되지 않았거나 이미 추적 중인 파일이 있으면 갱신을 중단합니다. `worklogs/`, 저장소별 기록 폴더 또는 `metric/` 자체가 Git 작업 트리의 루트여도 갱신을 중단합니다. 집계기는 대화 원문, 첨부 내용, 세션 식별자를 결과에 복사하거나 외부로 전송하지 않습니다. 작업 기록을 공유하기 전에는 직접 작성한 본문과 브랜치 이름도 확인하세요.

## 문제 해결

- **내장 스킬이 보이지 않아요.** 사용자 설정에서 `blacktokki-agent-plugin@blacktokki`가 켜져 있는지 확인한 뒤 Codex를 다시 시작하세요.
- **소스를 수정했는데 기록이 없어요.** 새 세션에서 `write-worklog`의 두 도구가 보이는지, Node.js와 Git을 실행할 수 있는지 확인하세요. 에이전트에 “이번 변경을 브랜치 작업 기록에 추가하고 검증해 줘”라고 요청하면 됩니다. Git 관리 대상이면 기록을 쓰기 전에 [작업 기록과 통합 지표 폴더](#프로젝트에-생기는-파일)를 모두 Git에서 제외해야 합니다.
- **외부 스킬을 받지 못했어요.** `npx` 실행 여부와 npm, GitHub 연결과 쓰기 권한을 확인한 뒤 같은 요청을 다시 보내세요. 같은 이름의 폴더나 심볼릭 링크가 있다면 내용을 확인하고 백업하세요. 계속 실패하면 [외부 스킬 확인](#외부-스킬-확인)을 참고하세요.
- **업데이트하고 싶어요.** [설치 명령](#사용자-단위-설치)을 다시 실행해 사용자 설치본을 갱신하고 Codex를 다시 시작하세요. 작업공간의 기록과 외부 스킬은 유지됩니다.
- **사용을 중단하고 싶어요.** 사용자 설정에서 플러그인을 끄면 해당 프로필의 모든 프로젝트에 적용됩니다.

## 플러그인 개발

[플러그인 저장소](https://github.com/blacktokki/blacktokki-agent-plugin)를 복제하고 원본을 수정하세요. 이 저장소에서 일반 세션을 열어도 사용자 설치본이 실행됩니다. 편집한 원본은 아래 테스트로 확인하고, 배포 후 사용자 설치본을 갱신하세요.

| 변경하려는 기능 | 먼저 볼 파일 |
| --- | --- |
| 이름, 버전, 설치 경로 | [매니페스트](plugin.json), [설치 도구용 목록](marketplace.json), [Codex용 목록](.agents/plugins/marketplace.json) |
| 작업 방안 검토 | [검토 지침](skills/review-work-approach/SKILL.md), [개발 착수 검토 기준](skills/review-work-approach/references/development-readiness.md) |
| 코드 리뷰 | [리뷰 대상과 문제 선별 기준](skills/open-code-review-custom/SKILL.md), [저장소별 결정 조회](skills/open-code-review-custom/scripts/review-context.mjs) |
| 작업 기록 | [MCP 설정](mcp.json), [읽기 전용 도구](scripts/worklog-mcp.mjs), [경로와 검사](scripts/worklog.mjs) |
| 주간 요약 | [근거와 집계 기준](skills/make-weekly-summary/SKILL.md), [작업 기록 작성과 검증](AGENTS.md#작업-기록-작성과-검증) |
| 외부 스킬 설치 | [고정 버전](rules/external-skills.json), [설치기](scripts/lib/project-skills.mjs), [제외 규칙](scripts/lib/project-data.mjs) |

### 테스트

저장소 루트에서 실행하세요. 처음 개발 환경을 준비하거나 잠금 파일이 바뀌면 `npm ci --ignore-scripts`로 평가 문서용 YAML 파서를 설치하세요. 플러그인 사용에는 이 패키지가 필요하지 않습니다.

```sh
node scripts/check-public-files.mjs
node --test scripts/__tests__/*.test.mjs
node scripts/evaluate-harness.mjs check
```

- 공개 파일의 경로와 본문에서 민감정보를 검사합니다. 별도 검사어를 지정하지 않으면 해당 검사만 생략합니다.
- 설치 테스트는 임시 Git 저장소에서 `npx skills`의 동작을 모의합니다. 세션 DB 테스트에는 JSON 출력을 지원하는 `sqlite3`가 필요하며 CI에서는 해당 테스트를 생략합니다.
- 마지막 명령은 스킬·MCP·미분류 [평가 사례](evals/README.md#실행-방법)의 구조를 확인합니다. 지침을 바꿨다면 실제 응답에서도 근거와 누락을 확인하세요.

### 외부 스킬 확인

새 테스트 저장소에서 [첫 요청](#첫-요청)을 보낸 뒤 `.agents/skills/`에 외부 스킬 네 개가 생겼는지 확인하세요. [수동 준비 절차](AGENTS.md#외부-스킬-준비)를 다시 실행하면 기존 편집을 유지하고 누락된 스킬만 복원합니다. 고정 버전을 변경했다면 새 작업 트리에서 실제 `npx skills` 설치를 확인하세요. 여러 저장소를 담은 상위 폴더에 설치했다면 하위 저장소마다 스킬이 다시 생기지 않는지 확인하세요.

### 배포 전 사용자 설치 검증

`PLUGIN_TEST_HOST`에 Codex 실행 파일의 절대 경로를 지정하세요. 이 검사는 `npx`로 설치 도구를 가져오므로 npm 연결이 필요할 수 있습니다.

```sh
PLUGIN_TEST_HOST="/path/to/codex" node --test scripts/__tests__/distribution.test.mjs
```

검사는 현재 편집 중인 배포 파일만 모아 임시 사용자 홈과 `CODEX_HOME`에 설치합니다. 플러그인 개발 원본과 별도 저장소에서 내장 스킬 세 개의 실제 경로와 작업 기록 MCP의 초기 지침을 확인하고 임시 폴더를 정리합니다. 기존 사용자 설정과 설치본은 유지됩니다. [압축본 제외 규칙](.gitattributes)은 테스트와 개발 전용 문서를 제외합니다.

[설계 결정](docs/decisions/README.md) · [변경 이력](CHANGELOG.md) · [에이전트 개발 지침](AGENTS.md)
