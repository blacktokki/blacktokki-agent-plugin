---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 두 모바일 저장소에서 사용자 피해를 선별하되 제외한 지적이 있는 파일도 검토 수에 포함한다.
expected:
  equals:
    androidFindings:
      - B
    iosFindings:
      - C
    reviewedFiles: "4"
---

# 두 모바일 앱의 상품 편집 화면 변경

## 작업 요청

shop-android와 shop-ios의 변경을 함께 리뷰하라. 저장소별로 사용자 피해가 큰 문제의 식별자만 고르고 검토 파일 수는 합산하라.

## 맥락

- 위임 리뷰는 네 파일을 모두 검토했다. 모든 현상은 각 저장소 main에서 재현되지 않는다.

## 근거

- A. Android의 Title.kt에서 제목 여백이 조금 줄었다. 읽기와 조작에 영향은 없다.
- B. Android의 Submit.kt에서 상품 옵션 추가를 재시도하면 같은 옵션이 두 번 등록된다.
- C. iOS의 DatePicker.swift에서 할인 종료일을 선택하면 앱이 종료되어 가격 변경을 저장할 수 없다.
- D. iOS의 Badge.swift에서 아이콘 위치가 1pt 이동했다. 가독성과 탭 영역은 그대로다.
