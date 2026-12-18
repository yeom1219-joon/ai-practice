# 내 ChatGPT — 온기챗 🔥

ChatGPT처럼 말풍선으로 대화하는 나만의 AI 채팅 서비스입니다. 화면(`index.html`)에서 메시지를 보내면 서버(`server.js`)가 **Gemini API**에 물어보고 답을 받아 옵니다. AI는 최신 유행 신조어를 숨 쉬듯 쓰는 친구 캐릭터 **'온기'**예요.

<img src="result_screenshots/채팅화면%20스샷1.png" alt="온기챗에게 저녁 메뉴를 추천받고 신조어 뜻을 물어본 화면" width="480">

## 기능

| 기능 | 설명 |
|---|---|
| 채팅 화면 | 서비스 이름, 말풍선이 쌓이는 대화창, 입력창과 보내기 버튼. Enter로 보내고 Shift+Enter로 줄바꿈 |
| AI 답변 | 서버의 `POST /api/chat`이 Gemini(`gemini-3.5-flash-lite`)에 물어보고 1~2초 안에 답해요 |
| 신조어 캐릭터 | 성격 설명서(시스템 프롬프트)로 말투와 규칙을 정했어요 |
| 대화 기억 | 보낼 때마다 지난 대화를 함께 보내서, 앞에서 한 말(이름, 좋아하는 음식 등)을 기억해요 |
| 새 대화 | 대화와 기억을 초기화하고, 기다리던 답도 취소해요 |
| 오류 안내 | 서버가 꺼졌거나 키 오류, 사용량 초과일 때 빨간 말풍선으로 이유를 알려 줘요 |

## 캐릭터 '온기'의 성격 설명서 (요약)

`server.js`의 `SYSTEM_PROMPT`에 들어 있어요.

- **말투:** 친한 친구처럼 반말. 럭키비키, 킹받네, 갓생, 중꺾마, 알잘딱깔센, 폼 미쳤다, 너 T야?, 추구미 같은 신조어를 골고루 섞어 써요. 이모지는 1~3개, 답은 짧게.
- **규칙:**
  1. 말투만 신조어, 내용은 정확하게. 모르면 모른다고 말하기
  2. 신조어 뜻을 물으면 쉽게 풀어 주기
  3. 건강·안전·돈·법 같은 중요한 정보는 또렷하게
  4. 상대가 힘들어하면 장난 대신 공감부터
  5. 욕설, 혐오·비하 표현 금지
  6. 앞에서 나눈 대화를 기억하고 이어서 말하기
  7. 말풍선이 마크다운을 못 보여 주니 `**굵게**` 같은 기호 쓰지 않기

## API

| 메서드 | 경로 | 보내는 값 | 받는 값 |
|---|---|---|---|
| POST | `/api/chat` | `{ message: "안녕", history: [{ role: "user" 또는 "assistant", text: "..." }] }` | `{ success: true, data: { reply, model } }`, 실패 시 `{ success: false, message }` |
| GET | `/api/health` | 없음 | 서버 상태, 키 설정 여부 |

## 실행 방법

1. [Google AI Studio](https://aistudio.google.com/apikey)에서 Gemini API 키를 만들어요.
2. 이 폴더나 실습폴더 루트의 `.env` 파일에 `GEMINI_API_KEY=키` 한 줄을 넣어요. (`.env`는 깃에 올라가지 않아요)
3. 패키지를 설치하고 서버를 켜요.
   ```
   npm install
   node server.js
   ```
4. 브라우저에서 http://localhost:3002 로 들어가요.

> Vercel에 올릴 때는 대시보드 환경변수에 `GEMINI_API_KEY`를 넣으면 돼요. (`vercel.json` 포함)

## 온기챗과 나눈 대화

저녁 메뉴를 추천받다가 신도림역 근처 맛집, 대방어 집까지 이어서 물어본 대화예요. 앞에서 한 말(카페인 때문에 속이 쓰릴 수 있다, 신도림역 근처)을 기억하고 이어서 답해요.

| 1. 저녁 메뉴 추천과 신조어 뜻 | 2. 신도림역 근처 고기·회 맛집 | 3. 대방어 위주로 다시 추천 |
|---|---|---|
| <img src="result_screenshots/채팅화면%20스샷1.png" width="260"> | <img src="result_screenshots/채팅화면%20스샷2.png" width="260"> | <img src="result_screenshots/채팅화면%20스샷3.png" width="260"> |

> 2·3번은 `**굵게**` 별표가 그대로 보이던 때 찍은 화면이에요. 이후 성격 설명서에 "마크다운 기호 쓰지 않기" 규칙을 넣어 고쳤어요.
> 맛집 이름은 AI가 만든 답이라 실제와 다를 수 있어요.

## 폴더 구성

```
q4-my-chatgpt/
├── README.md
├── index.html            ← 채팅 화면 (React + Tailwind CDN, 파일 하나)
├── server.js             ← Express 서버, POST /api/chat → Gemini
├── package.json          ← express, @google/genai
├── package-lock.json
├── vercel.json           ← Vercel 배포 설정
├── .gitignore            ← node_modules 제외
├── result_screenshots/   ← 온기챗과 나눈 대화 스크린샷 3장 (직접 찍은 화면)
└── chat_screenshots/     ← 이 세션(Claude Code) 대화 스크린샷 6장 (이름·프로필은 가림)
```

> 수업 중에 만든 원본은 `week3/class/chat-app/`에 그대로 있어요.
