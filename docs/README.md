# ClearDiscord Web

Discord 데이터 패키지의 ZIP에서 내 서버·DM 메시지를 검색하고 선택한 메시지를 JSON으로 백업합니다. 기간은 브라우저가 실행되는 기기의 시간대로 적용됩니다. 메시지 삭제는 **Discord에서 열기**를 눌러 Discord의 메시지 메뉴에서 직접 진행합니다.

브라우저가 ZIP을 처리하며 메시지를 별도 서버로 보내거나 브라우저 저장소에 기록하지 않습니다. 페이지를 새로 열면 작업 세션이 초기화됩니다. 백업에는 원문과 첨부파일 URL이 포함됩니다.

JSON과 이전 CSV 형식을 지원합니다. 압축 파일 128 MiB, 선택된 파일 압축 해제 합계 128 MiB, 개별 파일 64 MiB, 메시지 15만 건 및 보관 텍스트 1,200만 자까지 처리합니다.

## 로컬 실행

저장소 루트에서 `python -m http.server 8000 --directory docs`를 실행하고 브라우저에서 `http://localhost:8000/`을 여세요. 릴리스 ZIP을 풀었다면 해당 폴더에서 `python -m http.server 8000`을 실행하세요.

ZIP 처리는 동봉한 fflate로 수행합니다. 라이선스는 `vendor/fflate-LICENSE.txt`에 있습니다.
