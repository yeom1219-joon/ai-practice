// 할 일 목록 서버 — 화면(index.html) 서빙 + PostgreSQL 에 할 일 저장
const express = require('express');
const path = require('path');
const { Pool } = require('pg');

// ── Env: 로컬에서는 .env 파일을 읽는다 (Vercel 에서는 대시보드 환경변수 사용) ──
// 이 폴더부터 위로 4단계까지 .env 를 찾는다 (실습폴더 루트의 .env 도 읽힘).
for (let dir = __dirname, i = 0; i < 5; i++, dir = path.dirname(dir)) {
  try { process.loadEnvFile(path.join(dir, '.env')); } catch { /* 파일 없으면 다음 후보 */ }
}

// ── App init & config ────────────────────────
const app = express();
const PORT = process.env.PORT || 3004;

// DATABASE_URL_01 을 우선 쓰고, 없으면 database_url / DATABASE_URL 을 쓴다.
const DATABASE_URL = (
  process.env.DATABASE_URL_01 || process.env.database_url || process.env.DATABASE_URL || ''
).trim();

const pool = DATABASE_URL
  ? new Pool({ connectionString: DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 3 })
  : null;

// ── DB lazy init ─────────────────────────────
let dbInitialized = false;
async function initDB() {
  if (dbInitialized) return;
  if (!pool) throw new Error('DATABASE_URL_01 이 설정되지 않았어요.');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS todo_items (
      id         SERIAL PRIMARY KEY,
      text       TEXT NOT NULL,
      done       BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  dbInitialized = true;
}

// ── Middleware ───────────────────────────────
app.use(express.json());
app.use(express.static(path.join(__dirname)));

app.use('/api', async (_req, res, next) => {
  try {
    await initDB();
    next();
  } catch (err) {
    console.error('DB 초기화 실패:', err.message);
    res.status(500).json({ success: false, message: '데이터베이스에 연결하지 못했어요.' });
  }
});

const toTodo = (row) => ({ id: row.id, text: row.text, done: row.done });

function parseId(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ success: false, message: '잘못된 id 예요.' });
    return null;
  }
  return id;
}

// ── API routes ───────────────────────────────
// 목록 조회
app.get('/api/todos', async (_req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT id, text, done FROM todo_items ORDER BY id');
    res.json({ success: true, data: rows.map(toTodo) });
  } catch (err) { next(err); }
});

// 추가
app.post('/api/todos', async (req, res, next) => {
  try {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) return res.status(400).json({ success: false, message: '할 일 내용을 입력해 주세요.' });
    if (text.length > 200) return res.status(400).json({ success: false, message: '200자 이내로 입력해 주세요.' });
    const { rows } = await pool.query(
      'INSERT INTO todo_items (text) VALUES ($1) RETURNING id, text, done',
      [text]
    );
    res.status(201).json({ success: true, data: toTodo(rows[0]) });
  } catch (err) { next(err); }
});

// 완료 여부 변경
app.patch('/api/todos/:id', async (req, res, next) => {
  try {
    const id = parseId(req, res);
    if (id === null) return;
    if (typeof req.body?.done !== 'boolean') {
      return res.status(400).json({ success: false, message: 'done 은 true/false 여야 해요.' });
    }
    const { rows } = await pool.query(
      'UPDATE todo_items SET done = $1 WHERE id = $2 RETURNING id, text, done',
      [req.body.done, id]
    );
    if (!rows.length) return res.status(404).json({ success: false, message: '할 일을 찾지 못했어요.' });
    res.json({ success: true, data: toTodo(rows[0]) });
  } catch (err) { next(err); }
});

// 완료한 일 모두 삭제 (/:id 보다 먼저 등록)
app.delete('/api/todos/done', async (_req, res, next) => {
  try {
    const { rowCount } = await pool.query('DELETE FROM todo_items WHERE done = TRUE');
    res.json({ success: true, data: { deleted: rowCount } });
  } catch (err) { next(err); }
});

// 하나 삭제
app.delete('/api/todos/:id', async (req, res, next) => {
  try {
    const id = parseId(req, res);
    if (id === null) return;
    const { rowCount } = await pool.query('DELETE FROM todo_items WHERE id = $1', [id]);
    if (!rowCount) return res.status(404).json({ success: false, message: '할 일을 찾지 못했어요.' });
    res.json({ success: true, data: { id } });
  } catch (err) { next(err); }
});

// ── SPA fallback (Express 5 문법) ─────────────
app.get('/{*splat}', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// ── Error handler ────────────────────────────
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ success: false, message: '서버에서 문제가 생겼어요.' });
});

// ── Startup & export ─────────────────────────
if (require.main === module) {
  app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
}
module.exports = app;
