// 내 선풍기 사진(원본사진.webp) → 날씨 캐릭터 그림 3장 (images/sunny.png, rain.png, snow.png)
// 실행: node make-characters.mjs   (이미 있는 그림은 건너뛰므로 다시 실행해도 돈이 더 들지 않는다)
// 키: 실습폴더 .env 의 FAL_API_KEY (코드에는 적지 않는다)
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const here = import.meta.dirname;
for (const dir of [here, path.join(here, '../..')]) {
  try { process.loadEnvFile(path.join(dir, '.env')); } catch { /* 없으면 다음 후보 */ }
}
const KEY = (process.env.FAL_API_KEY || '').trim();
if (!KEY) throw new Error('.env 에 FAL_API_KEY 가 없어요.');

const MODEL = 'fal-ai/nano-banana-2/edit';
const toDataUri = async (file, mime) => `data:${mime};base64,${(await readFile(path.join(here, file))).toString('base64')}`;

const STYLE =
  'Style: adorable kawaii 3D toy mascot, soft matte clay render, rounded shapes, pastel colors, soft studio light. ' +
  'Square composition, the full character centered and large with a little margin on every side. ' +
  'Exactly one character. No text, no letters, no logos, no computer, no cables, no desk.';

const FIRST =
  'Turn the small desk fan in this photo into a cute mascot character. Keep it recognizable as the same fan: ' +
  'round head with a warm light-gray grille of thin curved radial ribs, a smooth light-gray center disc, dark olive-charcoal rim, ' +
  'short dark neck pole, and a dark rounded bowl-shaped base with one small round knob glowing soft pink. ' +
  'Put a simple happy face (two shiny black eyes, small smile, pink cheeks) on the center disc, enlarged a bit so the face reads clearly. ' +
  'Add two tiny stubby arms on the neck and two tiny feet under the base. ';

const SAME =
  'The first image is an existing mascot character, the second is the real fan it is based on. ' +
  'Draw exactly the same mascot from the first image again (same face, colors, grille, proportions, arms, feet and render style), in a new scene. ';

const JOBS = [
  { name: 'sunny', refs: [], prompt: `${FIRST}Scene: bright sunny day, clear light-blue sky, a smiling-warm round sun, a few tiny white clouds, green grass. It waves one hand cheerfully. ${STYLE}` },
  { name: 'rain', refs: ['images/sunny.png'], prompt: `${SAME}Scene: rainy day, soft gray-blue sky with raindrops and a small puddle. It wears a yellow raincoat cape and yellow rain boots and holds a small yellow umbrella above its head. ${STYLE}` },
  { name: 'snow', refs: ['images/sunny.png'], prompt: `${SAME}Scene: snowy winter day, pale blue sky, big soft snowflakes falling, snow on the ground. It wears a red knitted scarf around the neck and a small red beanie, and holds a tiny snowball. ${STYLE}` },
];

await mkdir(path.join(here, 'images'), { recursive: true });
const photo = await toDataUri('원본사진.webp', 'image/webp');

async function draw({ name, refs, prompt }) {
  const out = path.join(here, 'images', `${name}.png`);
  if (existsSync(out)) return console.log(`${name}: 이미 있어서 건너뜀`);
  const image_urls = [...(await Promise.all(refs.map((r) => toDataUri(r, 'image/png')))), photo];
  const res = await fetch(`https://fal.run/${MODEL}`, {
    method: 'POST',
    headers: { Authorization: `Key ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, image_urls, num_images: 1, aspect_ratio: '1:1', resolution: '1K', output_format: 'png' }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) throw new Error(`${name}: fal.ai ${res.status} ${(await res.text()).slice(0, 300)}`);
  const { images } = await res.json();
  const img = await fetch(images[0].url);
  if (!img.ok) throw new Error(`${name}: 그림 내려받기 실패 ${img.status}`);
  await writeFile(out, Buffer.from(await img.arrayBuffer()));
  console.log(`${name}: 저장 완료`);
}

await draw(JOBS[0]);                      // 맑음을 먼저 그리고
await Promise.all(JOBS.slice(1).map(draw)); // 같은 캐릭터로 비·눈을 그린다
