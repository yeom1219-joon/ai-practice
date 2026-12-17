// ── Module imports ─────────────────────────────
const express = require('express');
const path = require('path');

// ── Env: 로컬에서는 .env 파일을 읽는다 (Vercel 에서는 대시보드 환경변수 사용) ──
// 이 폴더부터 3단계 위(실습폴더 루트)까지 가까운 순서로 찾는다. 먼저 읽은 값이 우선.
// Node 20.12+ 내장 loadEnvFile 사용.
for (let i = 0, dir = __dirname; i <= 3; i++, dir = path.dirname(dir)) {
  try { process.loadEnvFile(path.join(dir, '.env')); } catch { /* 파일 없으면 다음 후보 */ }
}

// ── App init & config ──────────────────────────
const app = express();
const PORT = process.env.PORT || 3001; // weather-app 이 3000 을 쓰므로 기본 3001
const FAL_KEY = (process.env.FAL_API_KEY || process.env.FAL_KEY || '').trim();

const FAL_MODEL = 'fal-ai/flux-pro/kontext';  // 사진을 프롬프트대로 '편집'하는 모델
const FAL_APP = 'fal-ai/flux-pro';            // 상태/결과 URL 은 owner/app 까지만 사용 (전체 경로면 405)
const FAL_QUEUE = 'https://queue.fal.run';

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;      // Vercel 요청 본문 한도(4.5MB) 안쪽
const REQUEST_ID_RE = /^[0-9a-f-]{16,64}$/i;

// ── Prompt presets (프롬프트는 서버만 알고, 클라이언트는 presetId 만 보낸다) ──
const BASE_PROMPT =
  'Transform this photo into a cute 3D claymation figure made of handcrafted plasticine clay. ' +
  'Soft rounded chunky shapes, subtle fingerprint and tool marks on the clay surface, ' +
  'stop-motion animation look. Keep the same subject, identity, facial features, hairstyle, pose and composition.';

const PRESET_PROMPTS = {
  pastel: 'Pastel color palette with soft peachy and cream tones, plain light peach background.',
  vivid: 'Bright saturated play-doh colors, playful toy look, plain warm yellow background.',
  terracotta: 'Baked terracotta clay look, warm earthy orange-brown ceramic tones, plain sand background.',
  mint: 'Cool mint, aqua and white toy colors, fresh and clean, plain pale mint background.',
};

function buildPrompt(presetId, intensity, gloss) {
  const shape = intensity < 35
    ? 'Keep proportions close to the original, only lightly stylized.'
    : intensity < 70
      ? 'Moderately stylized with slightly bigger head and simplified features.'
      : 'Strongly stylized chibi proportions with a big head and very simplified chunky features.';
  const light = gloss
    ? 'Glossy soft studio lighting with gentle highlights.'
    : 'Matte clay finish with soft diffuse lighting.';
  return `${BASE_PROMPT} ${PRESET_PROMPTS[presetId]} ${shape} ${light}`;
}

// ── fal.ai helper ──────────────────────────────
async function falFetch(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { Authorization: `Key ${FAL_KEY}`, 'Content-Type': 'application/json', ...(options.headers || {}) },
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

// fal 오류를 사용자에게 보여줄 한국어 메시지로 변환 (키·내부정보 노출 금지)
function falErrorMessage(err) {
  if (err.status === 401 || err.status === 403) return 'AI 서버 인증에 실패했어요. API 키를 확인해 주세요.';
  if (err.status === 402) return 'AI 서버 크레딧이 부족해요.';
  if (err.status === 422) return '이 사진은 처리할 수 없어요. 다른 사진으로 시도해 주세요.';
  if (err.status === 429) return '요청이 많아요. 잠시 후 다시 시도해 주세요.';
  return 'AI 서버와 통신 중 문제가 생겼어요.';
}

// ── Middleware ─────────────────────────────────
app.use(express.json({ limit: '6mb' }));

// ── API routes: GET ────────────────────────────
// 프론트가 실제 AI 모드인지 데모 모드인지 판단
app.get('/api/health', (_req, res) => {
  res.json({ success: true, data: { ai: Boolean(FAL_KEY), model: FAL_MODEL } });
});

// 생성 상태 조회 (클라이언트가 주기적으로 폴링)
app.get('/api/generate/:id', async (req, res) => {
  const { id } = req.params;
  if (!REQUEST_ID_RE.test(id)) {
    return res.status(400).json({ success: false, message: '잘못된 요청 ID예요.' });
  }
  if (!FAL_KEY) return res.status(503).json({ success: false, message: 'AI 키가 설정되지 않았어요.' });

  try {
    const base = `${FAL_QUEUE}/${FAL_APP}/requests/${id}`;
    const st = await falFetch(`${base}/status`);

    if (st.status !== 'COMPLETED') {
      return res.json({ success: true, data: { status: st.status, queuePosition: st.queue_position ?? null } });
    }
    if (st.error) {
      console.error('[fal] job failed:', st.error_type, st.error);
      return res.status(502).json({ success: false, message: '이미지 생성에 실패했어요. 다른 사진이나 스타일로 다시 시도해 주세요.' });
    }

    const result = await falFetch(base);
    const image = result && result.images && result.images[0];
    if (!image || !image.url) {
      return res.status(502).json({ success: false, message: '생성 결과를 받지 못했어요.' });
    }
    if (Array.isArray(result.has_nsfw_concepts) && result.has_nsfw_concepts[0]) {
      return res.status(422).json({ success: false, message: '안전 필터에 걸려 결과를 보여줄 수 없어요.' });
    }
    res.json({ success: true, data: { status: 'COMPLETED', imageUrl: image.url, width: image.width, height: image.height } });
  } catch (err) {
    console.error('[fal] status error:', err.status, err.detail || err.message);
    res.status(err.status === 404 ? 404 : 502).json({ success: false, message: falErrorMessage(err) });
  }
});

// ── API routes: POST ───────────────────────────
// 생성 작업 제출 → requestId 반환 (오래 걸리는 작업이라 큐 방식 사용)
app.post('/api/generate', async (req, res) => {
  const { image, presetId, intensity = 60, gloss = true } = req.body || {};

  if (typeof image !== 'string' || !/^data:image\/(jpeg|png|webp);base64,/.test(image)) {
    return res.status(400).json({ success: false, message: 'image 는 JPEG/PNG/WEBP base64 data URL 이어야 해요.' });
  }
  const approxBytes = Math.floor((image.length - image.indexOf(',') - 1) * 3 / 4);
  if (approxBytes > MAX_IMAGE_BYTES) {
    return res.status(413).json({ success: false, message: '사진 용량이 너무 커요. (최대 4MB)' });
  }
  if (!Object.prototype.hasOwnProperty.call(PRESET_PROMPTS, presetId)) {
    return res.status(400).json({ success: false, message: '알 수 없는 스타일이에요.' });
  }
  const level = Number(intensity);
  if (!Number.isFinite(level) || level < 0 || level > 100) {
    return res.status(400).json({ success: false, message: 'intensity 는 0~100 사이여야 해요.' });
  }
  if (!FAL_KEY) return res.status(503).json({ success: false, message: 'AI 키가 설정되지 않았어요.' });

  try {
    const job = await falFetch(`${FAL_QUEUE}/${FAL_MODEL}`, {
      method: 'POST',
      body: JSON.stringify({
        prompt: buildPrompt(presetId, level, Boolean(gloss)),
        image_url: image,
        guidance_scale: 3.5,
        num_images: 1,
        output_format: 'jpeg',
        aspect_ratio: '1:1',
        safety_tolerance: '2',
      }),
    });
    res.status(202).json({ success: true, data: { requestId: job.request_id } });
  } catch (err) {
    console.error('[fal] submit error:', err.status, err.detail || err.message);
    res.status(502).json({ success: false, message: falErrorMessage(err) });
  }
});

// 정의되지 않은 API 는 JSON 404
app.use('/api', (_req, res) => res.status(404).json({ success: false, message: 'Not found' }));

// ── SPA fallback (Express 5 문법) ──────────────
// express.static 을 쓰지 않는다: server.js·package.json 같은 파일이 노출되지 않도록 index.html 만 서빙
app.get('/{*splat}', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// ── Error handler ──────────────────────────────
app.use((err, _req, res, _next) => {
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ success: false, message: '사진 용량이 너무 커요.' });
  }
  console.error(err);
  res.status(500).json({ success: false, message: 'Internal server error' });
});

// ── Startup & export ───────────────────────────
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Clayme server running on http://localhost:${PORT}`);
    console.log(FAL_KEY ? '✓ FAL API key loaded — AI 모드' : '✗ FAL API key 없음 — 프론트가 데모 모드로 동작');
  });
}
module.exports = app;
