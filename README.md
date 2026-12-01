# 불법 건축물 의심 후보 탐지 PoC

두 시점 항공영상의 변화를 건축물대장 footprint와 대조해 불법 건축물 **의심 후보**를 점수순으로 보여주는 브라우저 단독 웹 PoC입니다. 불법 여부를 판정하지 않습니다.

현재 상태: Stage 2 (비교 뷰어, 업로드, footprint 그리기)

## 실행 방법

ES 모듈은 `file://`에서 막히므로 정적 서버가 필요합니다.

```
python3 -m http.server 8000
```

Python이 없으면 다음 중 하나를 쓰세요.

```
py -m http.server 8000
npx serve -p 8000
```

브라우저에서 http://localhost:8000 을 엽니다.

## 모바일 버전

`/m/`에 모바일 전용 페이지가 있습니다 (전체 화면 뷰어, 하단 탭바와 바텀시트). 분석·뷰어 로직은 데스크톱과 같은 `js/app.js`를 공유합니다. 터치 기기의 좁은 화면(600px 이하)에서 `/`로 접속하면 자동으로 `/m/`으로 이동하며, `/?desktop=1`로 데스크톱 화면을 볼 수 있습니다.

## 구조

`index.html`, `styles.css`, `js/` 아래 모듈 (app, viewer, synth, pipeline, worker, registry, score, ui, export). 자세한 규칙은 [CLAUDE.md](CLAUDE.md) 참고.
