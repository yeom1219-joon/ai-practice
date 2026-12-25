// 송년회 초대장 만들기: AI 배경 1장(초대장배경.png) + 코드로 얹은 글자 → 초대장.png
// 실행: node make-invite.mjs   (배경이 이미 있으면 다시 만들지 않아서 돈이 더 들지 않는다)
// 키: 실습폴더 .env 의 FAL_API_KEY (코드에는 적지 않는다)
import { readFile, writeFile, rm, mkdtemp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const here = import.meta.dirname;
const BG = path.join(here, '초대장배경.png');
const OUT = path.join(here, '초대장.png');

const TITLE = '26년 송년회';
const WHEN = '12월 26일 토요일 저녁 6시';

const PROMPT =
  'A rich, cozy year-end winter evening illustration, vertical 4:5. ' +
  'Upper half: a calm deep navy-blue night sky with softly falling snow, simple and uncluttered, no moon, left empty as open space. ' +
  'Middle: distant snow-covered rooftops and pine trees with small warm glowing windows. ' +
  'Lower third: a long wooden table outdoors under light snow, overflowing with an abundant festive feast: ' +
  'a charcoal grill with sizzling meat, a steaming hot pot, many small side dishes, tangerines, a cake with strawberries, glasses, and warm candles. ' +
  'Golden candlelight against cool blue snow, painterly storybook style, fine detail, generous and heartwarming mood. ' +
  'No people, no text, no letters, no numbers, no signs, no labels, no logos, no watermark.';

async function makeBackground() {
  if (existsSync(BG)) return console.log('배경: 이미 있어서 건너뜀');
  process.loadEnvFile(path.join(here, '../../.env'));
  const KEY = (process.env.FAL_API_KEY || '').trim();
  if (!KEY) throw new Error('.env 에 FAL_API_KEY 가 없어요.');
  const res = await fetch('https://fal.run/fal-ai/nano-banana-2', {
    method: 'POST',
    headers: { Authorization: `Key ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: PROMPT, num_images: 1, aspect_ratio: '4:5', resolution: '1K', output_format: 'png' }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) throw new Error(`fal.ai ${res.status} ${(await res.text()).slice(0, 300)}`);
  const { images } = await res.json();
  console.log('그림 주소:', images[0].url); // 내려받기가 실패해도 다시 만들지 않고 이 주소에서 받는다
  const img = await fetch(images[0].url);
  if (!img.ok) throw new Error(`그림 내려받기 실패 ${img.status}`);
  await writeFile(BG, Buffer.from(await img.arrayBuffer()));
  console.log(`배경: ${images.length}장 저장 완료`);
}

async function addText() {
  const bg = (await readFile(BG)).toString('base64');
  const html = `<!DOCTYPE html><html lang="ko"><meta charset="utf-8"><style>
    * { margin: 0; box-sizing: border-box; }
    body { width: 1080px; height: 1350px; overflow: hidden; position: relative; text-align: center; color: #fff8e6;
      font-family: "Noto Serif KR", "Batang", serif; word-break: keep-all;
      background: linear-gradient(rgba(8,16,40,.5), rgba(8,16,40,.25) 38%, transparent 52%), url(data:image/png;base64,${bg}) center / cover; }
    h1 { position: absolute; top: 150px; width: 100%; font-size: 158px; font-weight: 800; line-height: 1.15; letter-spacing: -.03em;
      text-shadow: 0 4px 26px rgba(6,12,32,.65); }
    p { position: absolute; top: 372px; width: 100%; font-size: 60px; font-weight: 700; line-height: 1.3; letter-spacing: -.01em; color: #ffd98a;
      text-shadow: 0 2px 16px rgba(6,12,32,.8); }
  </style><body><h1>${TITLE}</h1><p>${WHEN}</p></body></html>`;
  const browser = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ].find(existsSync);
  if (!browser) throw new Error('크롬이나 엣지를 찾지 못했어요.');
  const tmp = await mkdtemp(path.join(tmpdir(), 'invite-'));
  try {
    const page = path.join(tmp, 'invite.html');
    await writeFile(page, html);
    execFileSync(browser, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
      '--window-size=1080,1350', `--user-data-dir=${path.join(tmp, 'profile')}`, `--screenshot=${OUT}`, pathToFileURL(page).href],
      { stdio: 'ignore', timeout: 60_000 });
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
  console.log('초대장.png 저장 완료');
}

await makeBackground();
await addText();
