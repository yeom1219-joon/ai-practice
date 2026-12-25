// ─────────────────────────────────────────────
// 내옷장.md 를 읽어서 기온에 맞는 옷을 고른다.
// 표의 기온은 "영하 5도 이하", "영하 5도~영상 5도", "0~10도", "23도 이상" 처럼 적으면 된다.
// ─────────────────────────────────────────────
const fs = require('fs/promises');
const path = require('path');

const CLOSET_FILE = path.join(__dirname, '내옷장.md');

/** "영하 5도" → -5, "영상 5도" → 5, "-3" → -3 */
function toNumber(text) {
  const m = text.match(/(영하|-|−)?\s*(\d+(?:\.\d+)?)/);
  if (!m) return null;
  return (m[1] ? -1 : 1) * Number(m[2]);
}

/** "0~10도" → { min: 0, max: 10 } (못 읽으면 null) */
function parseRange(text) {
  const parts = text.split(/[~～]/);
  if (parts.length === 2) {
    const [min, max] = parts.map(toNumber);
    return min === null || max === null ? null : { min, max };
  }
  const n = toNumber(text);
  if (n === null) return null;
  if (text.includes('이하')) return { min: -Infinity, max: n };
  if (text.includes('이상')) return { min: n, max: Infinity };
  return null;
}

function parseCloset(markdown) {
  return markdown
    .split(/\r?\n/)
    .filter((line) => line.trim().startsWith('|'))
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()))
    .map(([name, rangeText]) => ({ name, rangeText, range: parseRange(rangeText || '') }))
    .filter((c) => c.name && c.range);
}

const contains = ({ min, max }, t) => t >= min && t <= max;
const distance = ({ min, max }, t) => (t < min ? min - t : t > max ? t - max : 0);

/**
 * 기온에 맞는 옷 고르기. 화면에 보이는 숫자와 맞도록 반올림한 기온으로 비교한다.
 * 여러 벌이 맞으면 체감온도에도 맞는 옷을 먼저, 그래도 같으면 표에서 위에 있는 옷을 고른다.
 */
function pickOutfit(closet, temp, feelsLike) {
  if (!closet.length) return null;
  const t = Math.round(temp);
  const feels = Math.round(feelsLike);
  const matches = closet.filter((c) => contains(c.range, t));
  if (!matches.length) {
    const nearest = closet.reduce((a, b) => (distance(b.range, t) < distance(a.range, t) ? b : a));
    return { pick: nearest, others: [], exact: false };
  }
  const pick = matches.find((c) => contains(c.range, feels)) || matches[0];
  return { pick, others: matches.filter((c) => c !== pick), exact: true };
}

/** 받침에 맞는 조사: 코트 → 를, 롱패딩 → 을 */
function objectParticle(word) {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  return code >= 0 && code <= 11171 && code % 28 !== 0 ? '을' : '를';
}

/** 화면에 보여 줄 추천 (요청 때마다 파일을 다시 읽으므로 내옷장.md 를 고치면 바로 반영된다) */
async function recommend(temp, feelsLike) {
  let closet;
  try {
    closet = parseCloset(await fs.readFile(CLOSET_FILE, 'utf8'));
  } catch (err) {
    console.error(`[closet] ${err.message}`);
    return { line: '내옷장.md 를 읽지 못해서 옷을 고르지 못했어요.', item: null, others: [] };
  }
  const result = pickOutfit(closet, temp, feelsLike);
  if (!result) return { line: '내옷장.md 에 옷과 기온을 적어 주세요.', item: null, others: [] };
  const { pick, others, exact } = result;
  const line = exact
    ? `지금 ${Math.round(temp) + 0}도, ${pick.name}${objectParticle(pick.name)} 입고 나가요.`
    : `지금 ${Math.round(temp) + 0}도, 딱 맞는 옷은 없지만 ${pick.name}${pick.name && objectParticle(pick.name) === '을' ? '이' : '가'} 가장 가까워요.`;
  return { line, item: pick.name, range: pick.rangeText, others: others.map((c) => c.name) };
}

module.exports = { parseCloset, pickOutfit, recommend };
