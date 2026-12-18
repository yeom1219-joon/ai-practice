# 내 미드저니 — Dreamloom 🎨

미드저니처럼 프롬프트를 적고 「Imagine」을 누르면 AI 그림 4장이 만들어져 갤러리에 쌓이는 나만의 그림 생성 서비스입니다.
화면(`index.html`)이 서버(`server.js`)에 프롬프트를 보내면, 서버가 한국어를 **Gemini**로 영어로 바꾸고 **fal.ai**에 그림을 그려 달라고 해요.

<img src="result_screenshots/갤러리_16장.png" alt="Dreamloom 갤러리에 그림 16장이 4묶음으로 쌓인 화면" width="720">

## 기능

| 기능 | 설명 |
|---|---|
| 프롬프트 입력 | `/imagine` 입력창, 「Imagine」 버튼(Enter도 됨), 200자 제한, 예시 문장 4개 |
| 스타일 버튼 | 「수채화」「픽셀 아트」「3D 애니메이션」「흑백 스케치」를 누르면 프롬프트 뒤에 화풍 문구가 붙어요. 다시 누르면 빠지고, 다른 걸 누르면 바뀌어요 |
| 비율 | 1:1 정사각형(1024×1024), 3:4 세로(768×1024), 16:9 가로(1024×576) |
| 그림 4장 | 한 번 누르면 4장을 동시에 요청해서 한 카드로 묶어 보여 줘요 |
| 갤러리 | 최신 작품이 맨 앞에 격자로 쌓이고, 새로고침해도 서버에서 다시 불러와요 |
| 크게 보기 | 그림을 누르면 크게 보고, ← → 로 넘기고, 다운로드·프롬프트 복사, AI에 보낸 영어 프롬프트 확인 |
| 다시 만들기·삭제 | 🔄 같은 프롬프트로 4장 더, 🗑️ 서버에서도 삭제 |
| 오류 안내 | 키 없음, 크레딧 부족, 안전 검사, 요청 과다 등을 카드에 쉬운 말로 알려 주고 「다시」 버튼을 보여 줘요 |
| 연습용 그림 | AI를 못 쓸 때 화면이 직접 캔버스로 그린 추상화로 대신 볼 수 있어요 (스타일도 반영) |

## 마음에 드는 그림 3장

프롬프트와 고른 이유는 [`prompts.md`](prompts.md)에 정리했어요.

| 점프하는 자동차 추월 사고 ① | 점프하는 자동차 추월 사고 ② | 한강을 날아서 건너는 전기차 |
|---|---|---|
| <img src="images/01_점프하는_자동차_추월_사고_1.jpg" width="240"> | <img src="images/02_점프하는_자동차_추월_사고_2.jpg" width="240"> | <img src="images/03_한강을_날아서_건너는_전기차.jpg" width="240"> |

## 어떻게 동작하나요

```
화면(index.html) ── POST /api/imagine ──▶ 서버(server.js)
                                          ├─ 한국어면 Gemini(gemini-3.5-flash-lite)로 영어 번역
                                          ├─ fal.ai(fal-ai/flux/schnell)에 그림 요청
                                          └─ 받은 그림을 메모리에 보관 → 화면에 돌려줌
```

- 🔐 **API 키는 서버에서만** 읽어요. 화면 코드에는 키가 없고, 서버는 `index.html` 말고 다른 파일(`server.js`, `.env`, `node_modules` 등)을 내주지 않아요.
- 처음엔 Gemini 이미지 모델로 그리려 했지만, 무료 키는 이미지 생성 한도가 0이라 fal.ai로 바꿨어요. Gemini는 무료로 되는 번역에만 써요.
- 한 사람이 1분에 20장까지만 만들 수 있게 막아서 요금이 갑자기 늘지 않게 했어요.

## API

| 메서드 | 경로 | 보내는 값 | 받는 값 |
|---|---|---|---|
| POST | `/api/imagine` | `{ prompt, ratio?: "1:1"\|"3:4"\|"16:9", jobId? }` | `201 { success: true, data: { id, jobId, prompt, englishPrompt, ratio, imageUrl, dataUrl, ... } }` |
| GET | `/api/gallery` | 없음 | 지금까지 만든 그림 목록 (최신순, 그림은 `imageUrl`로 따로) |
| GET | `/api/images/:id` | 없음 | 그림 파일 |
| DELETE | `/api/images/:id` | 없음 | 그림 한 장 삭제 |
| GET | `/api/health` | 없음 | 서버 상태, 그림 모델, 키 설정 여부 (키 값은 안 보여 줌) |

실패하면 `{ success: false, message }`로 이유를 알려 줘요.

## 실행 방법

1. 이 폴더나 실습폴더 루트의 `.env` 파일에 키를 넣어요. (`.env`는 깃에 올라가지 않아요)
   ```
   FAL_API_KEY=fal.ai 키
   GEMINI_API_KEY=Gemini 키   # 없어도 되지만, 없으면 한국어를 번역 없이 그대로 보내요
   ```
2. 패키지를 설치하고 서버를 켜요.
   ```
   npm install
   node server.js
   ```
3. 브라우저에서 http://localhost:3003 으로 들어가요.

> 비용: FLUX schnell은 그림 1장에 약 $0.003, 「Imagine」 한 번(4장)에 약 $0.012예요.
> 그림은 서버 메모리에만 있어서 서버를 다시 켜면 사라져요. Vercel에 올릴 때는 대시보드 환경변수에 키를 넣으면 돼요. (`vercel.json` 포함)

## 폴더 구성

```
q6-my-midjourney/
├── README.md
├── prompts.md            ← 마음에 드는 그림 3장의 프롬프트(한국어·영어)와 고른 이유
├── index.html            ← 그림 생성 화면 (React + Tailwind CDN, 파일 하나)
├── server.js             ← Express 서버, /api/imagine → Gemini 번역 + fal.ai 그림
├── package.json          ← express, @google/genai
├── package-lock.json
├── vercel.json           ← Vercel 배포 설정
├── .gitignore            ← node_modules, .env 제외
├── images/               ← 마음에 드는 그림 3장 (1024×1024)
├── result_screenshots/   ← 갤러리에 그림 16장이 보이는 앱 화면
└── chat_screenshots/     ← 이 세션(Claude Code) 대화 화면 (계정 정보는 가림)
```

> 수업 중에 만든 원본은 `week3/class/dreamloom/`에 그대로 있어요.
