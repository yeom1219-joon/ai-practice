// ══════════════════════════════════════════════
//  Dreamloom 서버 — 화면에서 받은 프롬프트로 fal.ai 에게 그림을 그려 달라고 하고,
//  만든 그림을 메모리에 모아 갤러리로 돌려준다.
//  한국어 프롬프트는 Gemini(글 모델, 무료 등급 가능)가 먼저 영어로 바꿔 준다.
//  로컬: node server.js  /  Vercel: module.exports = app
//
//  🔐 FAL_API_KEY · GEMINI_API_KEY 는 오직 이 파일(서버)에서만 읽는다.
//     화면(index.html)은 /api/... 만 부르고, 키는 절대 브라우저로 나가지 않는다.
// ══════════════════════════════════════════════

// ── Module imports ───────────────────────────
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { GoogleGenAI } = require('@google/genai');

// ── Env: 로컬에서는 .env 파일을 읽는다 (Vercel 에서는 대시보드 환경변수 사용) ──
// Node 20.12+ 내장 loadEnvFile. 이 폴더부터 위로 4단계까지 .env 를 찾는다 (실습폴더 루트의 .env 도 읽힘).
for (let dir = __dirname, i = 0; i < 5; i++, dir = path.dirname(dir)) {
  try { process.loadEnvFile(path.join(dir, '.env')); } catch { /* 파일 없으면 다음 후보 */ }
}

// ── App init & config ────────────────────────
const app = express();
const PORT = process.env.PORT || 3003; // weather 3000, clay 3001, chat 3002 와 겹치지 않게

// 그림: fal.ai (.env 의 FAL_IMAGE_MODEL 로 바꿀 수 있음)
// FLUX schnell — 1장 1~2초, 1메가픽셀당 약 $0.003 로 싸고 빠르다.
const FAL_KEY = (process.env.FAL_API_KEY || process.env.FAL_KEY || '').trim();
const FAL_MODEL = (process.env.FAL_IMAGE_MODEL || 'fal-ai/flux/schnell').trim();
const FAL_URL = `https://fal.run/${FAL_MODEL}`;
const FAL_TIMEOUT_MS = 60_000;

// 번역: Gemini 글 모델 (무료 등급에서도 동작). 키가 없거나 실패하면 원래 프롬프트를 그대로 쓴다.
const GEMINI_KEY = (process.env.GEMINI_API_KEY || '').trim();
const TEXT_MODEL = (process.env.GEMINI_TEXT_MODEL || 'gemini-3.5-flash-lite').trim();
const TRANSLATE_TIMEOUT_MS = 10_000;
const translator = GEMINI_KEY ? new GoogleGenAI({ apiKey: GEMINI_KEY, httpOptions: { timeout: TRANSLATE_TIMEOUT_MS } }) : null;
const TRANSLATE_INSTRUCTION =
  "Translate the user's image-generation prompt into natural, vivid English for an AI image model. " +
  'Keep every subject and style detail. Do not add new subjects. Output only the English prompt, without quotes.';

const MAX_PROMPT_LENGTH = 200;    // 화면의 입력 제한과 같게
const RATIOS = {                  // 화면의 비율 → fal.ai 그림 크기
  '1:1': 'square_hd',             // 1024×1024
  '3:4': 'portrait_4_3',          // 768×1024
  '16:9': 'landscape_16_9',       // 1024×576
};
const MAX_IMAGES = 60;            // 메모리에 두는 그림 수 (넘으면 오래된 것부터 지운다)
const RATE_LIMIT = { windowMs: 60_000, max: 20 }; // 한 사람(IP)당 1분에 20장까지 (Imagine 한 번 = 4장)
const JOB_ID_PATTERN = /^[\w-]{1,64}$/;           // 화면이 보내는 '묶음 ID' (한 번 누를 때 만든 4장을 묶는다)

// ── In-memory data stores ────────────────────
// 재시작하면 비워진다 (Vercel 에서는 인스턴스마다 따로라서 갤러리가 오래 유지되지 않는다).
let gallery = [];               // [{ id, jobId, prompt, englishPrompt, ratio, model, mimeType, createdAt }]  최신이 앞
const imageData = new Map();    // id → { buffer, mimeType }  (그림 바이트는 목록과 따로 보관)
const requestLog = new Map();   // ip → [요청 시각들]  (간단한 요청 횟수 제한)
const translations = new Map(); // 한국어 프롬프트 → 영어 번역 Promise (4장이 같은 번역을 한 번만 쓰게)

// ── Middleware ───────────────────────────────
app.use(express.json({ limit: '20kb' })); // 프롬프트만 받으니 작게
// 정적 파일은 index.html 하나뿐이라 express.static 으로 폴더 전체를 열지 않는다.
// (열면 /server.js, /package.json, /node_modules/... 까지 누구나 받아 갈 수 있다)
// 화면은 맨 아래 SPA fallback 이 index.html 로 보내 준다.

// ── Helpers ──────────────────────────────────
function toPublic(item) {
  return { ...item, imageUrl: `/api/images/${item.id}` };
}

function saveImage(item, buffer) {
  gallery.unshift(item);
  imageData.set(item.id, { buffer, mimeType: item.mimeType });
  while (gallery.length > MAX_IMAGES) imageData.delete(gallery.pop().id);
}

// 1분 동안 같은 IP 가 보낸 요청 수를 세서 너무 많으면 막는다 (API 요금 보호)
function isRateLimited(ip) {
  const now = Date.now();
  const recent = (requestLog.get(ip) || []).filter((t) => now - t < RATE_LIMIT.windowMs);
  if (recent.length >= RATE_LIMIT.max) { requestLog.set(ip, recent); return true; }
  recent.push(now);
  requestLog.set(ip, recent);
  return false;
}

// 한국어(한글)가 들어 있으면 영어로 바꾼다. 실패해도 그림은 원래 프롬프트로 계속 그린다.
function toEnglish(prompt) {
  if (!/[ㄱ-ㅎㅏ-ㅣ가-힣]/.test(prompt) || !translator) return Promise.resolve(prompt);
  if (!translations.has(prompt)) {
    const job = translator.models
      .generateContent({ model: TEXT_MODEL, contents: prompt, config: { systemInstruction: TRANSLATE_INSTRUCTION } })
      .then((res) => (res.text || '').trim().replace(/^["']|["']$/g, '') || prompt)
      .catch((err) => {
        console.warn('[translate] 실패, 원문 사용:', err?.status ?? '', String(err?.message ?? err).slice(0, 120));
        translations.delete(prompt); // 실패는 기억하지 않고 다음에 다시 시도
        return prompt;
      });
    translations.set(prompt, job);
    if (translations.size > 200) translations.delete(translations.keys().next().value);
  }
  return translations.get(prompt);
}

// fal.ai 호출. 실패하면 status 를 단 에러를 던진다.
async function falGenerate(englishPrompt, ratio) {
  const res = await fetch(FAL_URL, {
    method: 'POST',
    headers: { Authorization: `Key ${FAL_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: englishPrompt,
      image_size: RATIOS[ratio],
      num_images: 1,
      enable_safety_checker: true,
    }),
    signal: AbortSignal.timeout(FAL_TIMEOUT_MS),
  });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = { raw: text }; }
  if (!res.ok) {
    const err = new Error(`fal.ai ${res.status}`);
    err.status = res.status;
    err.detail = body;
    throw err;
  }
  return body;
}

// fal.ai 가 준 그림 주소에서 그림 바이트를 받아 온다 (fal 주소는 오래가지 않을 수 있어서 서버가 보관)
async function downloadImage(url) {
  const { protocol } = new URL(url);
  if (protocol !== 'https:') throw Object.assign(new Error('unexpected image url'), { status: 502 });
  const res = await fetch(url, { signal: AbortSignal.timeout(FAL_TIMEOUT_MS) });
  if (!res.ok) throw Object.assign(new Error(`image download ${res.status}`), { status: 502 });
  return Buffer.from(await res.arrayBuffer());
}

// fal.ai 에러 → 사용자에게 보여 줄 { status, message } (키·내부 정보는 노출하지 않는다)
function explainError(err) {
  const detail = JSON.stringify(err?.detail || '');
  if (err?.status === 401) {
    return { status: 500, message: 'fal.ai 키가 올바르지 않아요. 서버의 FAL_API_KEY 를 확인해 주세요.' };
  }
  if (err?.status === 402 || /balance|credit|billing/i.test(detail)) {
    return { status: 402, message: 'fal.ai 크레딧이 부족해요. fal.ai 대시보드에서 충전해 주세요.' };
  }
  if (err?.status === 403) {
    return { status: 500, message: 'fal.ai 키에 권한이 없어요. 서버의 FAL_API_KEY 를 확인해 주세요.' };
  }
  if (err?.status === 404) {
    return { status: 500, message: `그림 모델(${FAL_MODEL})을 찾을 수 없어요. FAL_IMAGE_MODEL 을 확인해 주세요.` };
  }
  if (err?.status === 422 || err?.status === 400) {
    return { status: 400, message: '이 프롬프트로는 그림을 만들 수 없어요. 다르게 적어 주세요.' };
  }
  if (err?.status === 429) {
    return { status: 429, message: '요청이 많아요. 조금 뒤에 다시 시도해 주세요.' };
  }
  if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
    return { status: 504, message: '그림이 너무 오래 걸려요. 잠시 뒤 다시 시도해 주세요.' };
  }
  if (err instanceof TypeError && /fetch/i.test(err.message)) {
    return { status: 502, message: 'AI 서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.' };
  }
  if (err?.status >= 500) {
    return { status: 502, message: 'AI 서버에서 오류가 났어요. 잠시 뒤 다시 시도해 주세요.' };
  }
  return { status: 500, message: '서버에서 알 수 없는 오류가 났어요.' };
}

// ── API routes: GET ──────────────────────────
app.get('/api/health', (_req, res) => {
  res.json({
    success: true,
    data: {
      ok: true,
      provider: 'fal.ai',
      model: FAL_MODEL,
      hasApiKey: Boolean(FAL_KEY),
      translator: translator ? TEXT_MODEL : null,
      images: gallery.length,
    },
  });
});

// 지금까지 만든 그림 목록 (최신순). 그림 자체는 imageUrl 로 따로 받는다.
// 응답: { success: true, data: [{ id, jobId, prompt, englishPrompt, ratio, model, mimeType, createdAt, imageUrl }] }
app.get('/api/gallery', (_req, res) => {
  res.json({ success: true, data: gallery.map(toPublic) });
});

// 그림 파일 (갤러리의 imageUrl 이 가리키는 곳)
app.get('/api/images/:id', (req, res) => {
  const image = imageData.get(req.params.id);
  if (!image) return res.status(404).json({ success: false, message: '그림을 찾을 수 없어요.' });
  res.set('Content-Type', image.mimeType);
  res.set('Cache-Control', 'public, max-age=31536000, immutable'); // id 마다 그림이 바뀌지 않으니 오래 캐시
  res.send(image.buffer);
});

// ── API routes: POST ─────────────────────────
// 요청: { prompt: "노을 지는 바다 위 고래", ratio?: "1:1" | "3:4" | "16:9", jobId?: "묶음 ID" }
// 응답: { success: true, data: { id, jobId, prompt, englishPrompt, ratio, model, mimeType, createdAt, imageUrl, dataUrl } }
//       dataUrl 은 바로 화면에 띄울 수 있는 그림 (Vercel 에서는 다음 요청이 다른 인스턴스로 갈 수 있어서 함께 준다)
app.post('/api/imagine', async (req, res) => {
  const { prompt, ratio = '1:1', jobId } = req.body || {};

  // 1) 입력 검사
  if (typeof prompt !== 'string' || !prompt.trim()) {
    return res.status(400).json({ success: false, message: '어떤 그림을 원하는지 적어 주세요.' });
  }
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return res.status(400).json({ success: false, message: `프롬프트는 ${MAX_PROMPT_LENGTH}자까지 적을 수 있어요.` });
  }
  if (!Object.hasOwn(RATIOS, ratio)) {
    return res.status(400).json({ success: false, message: `비율은 ${Object.keys(RATIOS).join(', ')} 중 하나여야 해요.` });
  }
  if (jobId !== undefined && (typeof jobId !== 'string' || !JOB_ID_PATTERN.test(jobId))) {
    return res.status(400).json({ success: false, message: 'jobId 는 영문·숫자·-·_ 64자 이내여야 해요.' });
  }
  if (!FAL_KEY) {
    return res.status(500).json({
      success: false,
      message: '서버에 FAL_API_KEY 가 설정되지 않았어요. .env 파일에 키를 넣고 서버를 다시 켜 주세요.',
    });
  }
  if (isRateLimited(req.ip)) {
    return res.status(429).json({ success: false, message: `1분에 ${RATE_LIMIT.max}장까지 만들 수 있어요. 잠시 뒤 다시 시도해 주세요.` });
  }

  try {
    // 2) 한국어면 영어로 바꾸고 fal.ai 에게 그림 요청
    const cleanPrompt = prompt.trim();
    const englishPrompt = await toEnglish(cleanPrompt);
    const result = await falGenerate(englishPrompt, ratio);

    // 3) 결과 확인 — 안전 검사에 걸리면 그림 대신 검은 화면이 오므로 막는다
    const image = result?.images?.[0];
    if (!image?.url) {
      return res.status(502).json({ success: false, message: '그림을 받지 못했어요. 다시 시도해 주세요.' });
    }
    if (result.has_nsfw_concepts?.[0]) {
      return res.status(422).json({
        success: false,
        message: '안전 검사에 걸려 이 그림은 보여 드릴 수 없어요. 표현을 바꿔 다시 시도해 주세요.',
      });
    }

    // 4) 그림을 받아 메모리에 저장하고 돌려주기
    const buffer = await downloadImage(image.url);
    const mimeType = image.content_type || 'image/jpeg';
    const id = crypto.randomUUID();
    const item = {
      id,
      jobId: jobId || id,
      prompt: cleanPrompt,
      englishPrompt,
      ratio,
      model: FAL_MODEL,
      mimeType,
      createdAt: new Date().toISOString(),
    };
    saveImage(item, buffer);

    res.status(201).json({
      success: true,
      data: { ...toPublic(item), dataUrl: `data:${mimeType};base64,${buffer.toString('base64')}` },
    });
  } catch (err) {
    // 5) 자세한 내용은 서버 로그에만, 사용자에게는 알아듣기 쉬운 말로
    console.error('[api/imagine]', err?.status ?? '', err?.name ?? '', JSON.stringify(err?.detail ?? err?.message ?? '').slice(0, 300));
    const { status, message } = explainError(err);
    res.status(status).json({ success: false, message });
  }
});

// ── API routes: DELETE ───────────────────────
// 그림 한 장 지우기. 응답: { success: true, data: { id } }
app.delete('/api/images/:id', (req, res) => {
  const index = gallery.findIndex((item) => item.id === req.params.id);
  if (index === -1) return res.status(404).json({ success: false, message: '그림을 찾을 수 없어요.' });
  gallery.splice(index, 1);
  imageData.delete(req.params.id);
  res.json({ success: true, data: { id: req.params.id } });
});

// ── 없는 API 경로 ────────────────────────────
app.all('/api/{*splat}', (_req, res) => {
  res.status(404).json({ success: false, message: '없는 API 경로예요.' });
});

// ── SPA fallback (Express 5 문법) ─────────────
app.get('/{*splat}', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// ── Error handler ────────────────────────────
app.use((err, _req, res, _next) => {
  console.error(err);
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, message: '요청 형식(JSON)이 올바르지 않아요.' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ success: false, message: '요청이 너무 커요.' });
  }
  res.status(500).json({ success: false, message: 'Internal server error' });
});

// ── Startup & export ─────────────────────────
// Local: 서버 시작 / Vercel: app export
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Dreamloom 서버 실행 중 → http://localhost:${PORT}  (그림: fal.ai ${FAL_MODEL})`);
    if (!FAL_KEY) console.warn('⚠️  FAL_API_KEY 가 없어요. .env 에 넣어야 /api/imagine 이 동작해요.');
    if (!translator) console.warn('ℹ️  GEMINI_API_KEY 가 없어 한국어 프롬프트를 번역하지 않고 그대로 보내요.');
  });
}
module.exports = app;
