# Blacktokki Agent Plugin 결정 기록 (ADR)

플러그인에서 유지하는 설계 결정과 그 이유를 정리한다. 앞선 결정의 일부를 바꾼 경우 관련 문서에 후속 결정을 연결한다. 예를 들어 날짜별 수치를 보존하는 원칙은 [ADR-2605](2605-preserve-daily-worklog-metrics.md#decision)에, 불완전한 과거 날짜를 다시 계산하는 조건은 [ADR-2607](2607-measure-concurrent-sessions.md#decision)에 있다.

## 작성 기준

- 파일명은 `YYNN-title-with-dashes.md`로 정한다. `YY`는 연도, `NN`은 해당 연도 안의 순번이다.
- 상태와 날짜를 기록한다. 새 결정은 `proposed`로 시작하고 검토 후 `accepted` 또는 `rejected`로 갱신한다. 결정이 교체되면 `superseded`로 표시하고 후속 문서로 연결한다.
- 문제, 결정, 영향, 대안과 검증 방법을 명시한다. 검증 항목은 재확인할 기준이다. 실행 결과는 변경 이력에 기록한다.
- 독립 배포 전부터 적용한 결정은 채택 날짜를 유지하고 현재 구현과의 관계를 설명한다. 다른 저장소의 커밋이나 로컬 작업 기록이 없어도 이유를 이해할 수 있도록 작성한다.

## ADRs

- [플러그인 원본을 통합하고 자원 소유를 분리한다](2601-centralize-plugin-source.md) (accepted, 2026-08-18)
- [근거 기반 검토와 결정적 평가를 분리한다](2602-separate-evidence-review-and-evaluation.md) (accepted, 2026-11-26)
- [업무 산출물을 채팅 메시지로 제공한다](2603-answer-workflows-in-chat.md) (accepted, 2026-12-03)
- [현재 작업공간에 저장소와 브랜치별로 worklog를 모은다](2604-centralize-local-worklogs.md) (accepted, 2026-12-03)
- [날짜별 메트릭을 보존하고 확인된 값만 집계한다](2605-preserve-daily-worklog-metrics.md) (accepted, 2026-12-03)
- [작업공간의 브랜치별 통합 지표를 저장한다](2606-integrate-shared-worklog-metrics.md) (accepted, 2026-12-07)
- [업무 간 동시 작업 시간을 기본 세션별 실행 구간으로 계산한다](2607-measure-concurrent-sessions.md) (accepted, 2026-12-24)
- [업무 페르소나를 바탕으로 개발 방향의 결정·재검토·기록 기준을 정한다](2608-check-development-decisions.md) (proposed, 2026-12-30)
