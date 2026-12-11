// hwp 스킬 공용 도구: rhwp(WASM) 불러오기, 그림 크기 읽기, 크롬으로 쪽 그림/PDF 만들기
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath, pathToFileURL } from 'url';

export const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WASM = path.join(SKILL_DIR, 'node_modules', '@rhwp', 'core', 'rhwp_bg.wasm');

export const HU_PER_MM = 7200 / 25.4; // HWPUNIT: 1인치 = 7200
export const mm2hu = (v) => Math.round(v * HU_PER_MM);
export const hu2mm = (v) => Math.round((v / HU_PER_MM) * 10) / 10;

/** @rhwp/core를 초기화해 모듈을 돌려준다. 설치가 안 돼 있으면 설치 명령을 알려 주고 끝낸다. */
export async function loadRhwp() {
  if (!fs.existsSync(WASM)) {
    console.error(`@rhwp/core가 아직 설치되지 않았어요. 한 번만 실행하세요:\n  npm install --prefix "${SKILL_DIR}"`);
    process.exit(2);
  }
  // rhwp는 한글 기본 글꼴 폭을 내장 값으로 계산하지만, 초기화 전에 이 함수가 있어야 한다(README 요구).
  // Node엔 canvas가 없으니 근사값: 한글/한자 1em, 라틴 0.55em, 공백 0.3em.
  globalThis.measureTextWidth ??= (font, text) => {
    const m = /([\d.]+)px/.exec(font); const s = m ? +m[1] : 13.33;
    let w = 0;
    for (const ch of text) { const c = ch.codePointAt(0); w += c === 32 ? s * 0.3 : c < 0x2000 ? s * 0.55 : s; }
    return w;
  };
  const mod = await import('@rhwp/core');
  mod.initSync({ module: fs.readFileSync(WASM) });
  return mod;
}

/** 아주 단순한 인자 해석: --key value, --key=value, -o value, 나머지는 위치 인자. booleans에 든 이름은 값 없이 쓰는 스위치. */
export function parseArgs(argv, booleans = []) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-o') { out.out = argv[++i]; continue; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const key = a.slice(2, eq > 0 ? eq : undefined);
      if (eq > 0) out[key] = a.slice(eq + 1);
      else if (booleans.includes(key)) out[key] = true;
      else out[key] = argv[++i];
      continue;
    }
    out._.push(a);
  }
  return out;
}

/** JPEG/PNG/GIF/BMP 머리에서 크기를 읽는다. 모르는 형식이면 null. */
export function imageSize(buf) {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), ext: 'png' };
  if (buf.length > 10 && buf.toString('ascii', 0, 3) === 'GIF') return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8), ext: 'gif' };
  if (buf.length > 26 && buf.toString('ascii', 0, 2) === 'BM') return { w: buf.readInt32LE(18), h: Math.abs(buf.readInt32LE(22)), ext: 'bmp' };
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      if (marker === 0xd8 || marker === 0x01 || marker === 0xff || (marker >= 0xd0 && marker <= 0xd7)) { i += marker === 0xff ? 1 : 2; continue; }
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7), ext: 'jpg' };
      }
      i += 2 + len;
    }
  }
  return null;
}

/**
 * 그림 파일을 HWP에 넣을 수 있는 형태(바이트, 크기, 확장자)로 돌려준다.
 * HEIC·WebP·TIFF 등은 맥 기본 도구 sips로 JPEG로 바꿔서 넣는다.
 */
export function loadImage(file) {
  let buf = fs.readFileSync(file);
  let size = imageSize(buf);
  if (!size) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hwp-img-'));
    const out = path.join(tmp, path.basename(file).replace(/\.[^.]+$/, '') + '.jpg');
    execFileSync('sips', ['-s', 'format', 'jpeg', file, '--out', out], { stdio: 'ignore' });
    buf = fs.readFileSync(out);
    fs.rmSync(tmp, { recursive: true, force: true });
    size = imageSize(buf);
    if (!size) throw new Error(`그림 형식을 읽지 못했어요: ${file}`);
  }
  return { bytes: new Uint8Array(buf), ...size };
}

/** 크롬(또는 Playwright가 받아 둔 Chromium) 실행 파일을 찾는다. CHROME 환경변수가 있으면 그것을 쓴다. */
export function findChrome() {
  if (process.env.CHROME && fs.existsSync(process.env.CHROME)) return process.env.CHROME;
  const cands = [];
  const pw = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
  if (fs.existsSync(pw)) {
    const dirs = fs.readdirSync(pw).filter((n) => /^chromium-\d+$/.test(n)).sort((a, b) => +b.split('-')[1] - +a.split('-')[1]);
    for (const d of dirs) {
      for (const sub of fs.readdirSync(path.join(pw, d))) {
        const sp = path.join(pw, d, sub);
        if (!fs.statSync(sp).isDirectory()) continue;
        for (const app of fs.readdirSync(sp).filter((n) => n.endsWith('.app'))) {
          const macos = path.join(sp, app, 'Contents', 'MacOS');
          if (fs.existsSync(macos)) for (const exe of fs.readdirSync(macos)) cands.push(path.join(macos, exe));
        }
      }
    }
  }
  cands.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium');
  return cands.find((p) => fs.existsSync(p)) || null;
}

function runChrome(args) {
  const exe = findChrome();
  if (!exe) throw new Error('크롬/Chromium을 찾지 못했어요. CHROME 환경변수에 실행 파일 경로를 넣어 주세요.');
  // 주의: --user-data-dir로 새 프로필을 주면 이 맥에서 헤드리스 크롬이 멈춘다(키체인 대기로 보임). 프로필은 지정하지 않는다.
  try {
    // --allow-file-access-from-files: 내려받아 둔 글꼴(file://)을 file:// 쪽 그림에서 읽게 한다.
    execFileSync(exe, ['--headless', '--disable-gpu', '--hide-scrollbars', '--use-mock-keychain', '--allow-file-access-from-files', ...args], { stdio: 'ignore', timeout: 90000 });
  } catch (e) {
    throw new Error(`크롬 실행이 실패하거나 90초 안에 끝나지 않았어요 (${e.code || e.signal || e.message})`);
  }
}

// rhwp 사이트와 같은 함초롬 웹폰트(눈누 CDN, 각 10MB 안팎). 크롬을 쪽마다 새로 띄우면 매번 다시 받으므로
// 처음 한 번 ~/Library/Caches/hwp-skill-fonts 에 받아 두고 쓴다. 못 받으면 CDN 주소를 그대로 쓰고,
// 그것도 안 되면(오프라인) 시스템 글꼴로 대신 그려진다 — 쪽 나눔은 rhwp가 정하므로 달라지지 않는다.
const FONT_CACHE = path.join(os.homedir(), 'Library', 'Caches', 'hwp-skill-fonts');
const WEB_FONTS = [
  { names: ['함초롬돋움', 'HCR Dotum'], file: 'HCRDotum.woff', url: 'https://cdn.jsdelivr.net/gh/projectnoonnu/noonfonts_four@1.0/HCRDotum.woff' },
  { names: ['함초롬바탕', 'HCR Batang'], file: 'HCRBatang.woff', url: 'https://cdn.jsdelivr.net/gh/projectnoonnu/noonfonts_2104@1.0/HANBatang.woff' },
];
let fontCssMemo = null;
function fontCss() {
  if (fontCssMemo) return fontCssMemo;
  const rules = [];
  for (const f of WEB_FONTS) {
    const local = path.join(FONT_CACHE, f.file);
    if (!fs.existsSync(local)) {
      try {
        fs.mkdirSync(FONT_CACHE, { recursive: true });
        execFileSync('curl', ['-fsSL', '--max-time', '180', '-o', `${local}.part`, f.url], { stdio: 'ignore' });
        if (fs.readFileSync(`${local}.part`).subarray(0, 4).toString('latin1') !== 'wOFF') throw new Error('not woff');
        fs.renameSync(`${local}.part`, local);
      } catch {
        fs.rmSync(`${local}.part`, { force: true });
      }
    }
    const src = fs.existsSync(local) ? pathToFileURL(local).href : f.url;
    for (const n of f.names) rules.push(`@font-face{font-family:'${n}';src:url(${src}) format('woff')}`);
  }
  return (fontCssMemo = rules.join('\n'));
}

const svgSize = (svg) => {
  const w = /<svg[^>]*\swidth="([\d.]+)"/.exec(svg); const h = /<svg[^>]*\sheight="([\d.]+)"/.exec(svg);
  return { w: w ? Math.ceil(+w[1]) : 794, h: h ? Math.ceil(+h[1]) : 1123 };
};

/** 열린 문서의 모든 쪽을 PNG로 그리고, 한눈에 보는 overview.png도 만든다. */
export function renderPages(doc, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const n = doc.pageCount();
  const pngs = [];
  let thumb = { w: 400, h: 566 };
  for (let p = 0; p < n; p++) {
    const svg = doc.renderPageSvg(p);
    const { w, h } = svgSize(svg);
    thumb = { w: 400, h: Math.round((400 * h) / w) };
    const html = path.join(dir, `.page-${p + 1}.html`);
    fs.writeFileSync(html, `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${fontCss()}html,body{margin:0;background:#fff}svg{display:block}</style></head><body>${svg}</body></html>`);
    const png = path.join(dir, `page-${p + 1}.png`);
    runChrome([`--window-size=${w},${h}`, `--screenshot=${png}`, '--virtual-time-budget=8000', pathToFileURL(html).href]);
    fs.rmSync(html, { force: true });
    pngs.push(png);
  }
  const cols = Math.min(n, 4), rows = Math.ceil(n / cols), gap = 12;
  const W = cols * thumb.w + (cols + 1) * gap, H = rows * thumb.h + (rows + 1) * gap;
  const ovHtml = path.join(dir, '.overview.html');
  fs.writeFileSync(ovHtml, `<!DOCTYPE html><html><body style="margin:0;background:#8a8a8a;width:${W}px;height:${H}px;display:grid;grid-template-columns:repeat(${cols},${thumb.w}px);gap:${gap}px;padding:${gap}px;box-sizing:border-box">${pngs.map((f) => `<img src="${pathToFileURL(f).href}" style="width:${thumb.w}px;height:${thumb.h}px;display:block">`).join('')}</body></html>`);
  const overview = path.join(dir, 'overview.png');
  runChrome([`--window-size=${W},${H}`, `--screenshot=${overview}`, pathToFileURL(ovHtml).href]);
  fs.rmSync(ovHtml, { force: true });
  return { pages: pngs, overview };
}

/** 열린 문서를 PDF로 저장한다(쪽마다 rhwp가 그린 SVG를 크롬으로 인쇄). */
export function printPdf(doc, outPdf) {
  const pd = JSON.parse(doc.getPageDef(0));
  let wmm = hu2mm(pd.width), hmm = hu2mm(pd.height);
  if (pd.landscape && wmm < hmm) [wmm, hmm] = [hmm, wmm];
  const n = doc.pageCount();
  const pages = [];
  // 쪽마다 그린 SVG는 clipPath id(cell-clip-41 등)가 서로 겹친다. 한 HTML에 모으면 뒤쪽 SVG가 앞쪽의
  // 잘라내기 영역을 가리켜 표 칸 글자가 잘리거나 사라지므로, 쪽 번호를 붙여 id를 쪽마다 다르게 만든다.
  for (let p = 0; p < n; p++) {
    const svg = doc.renderPageSvg(p)
      .replace(/\bid="([^"]+)"/g, `id="p${p + 1}-$1"`)
      .replace(/url\(#([^)]+)\)/g, `url(#p${p + 1}-$1)`)
      .replace(/href="#([^"]+)"/g, `href="#p${p + 1}-$1"`);
    pages.push(`<div class="pg">${svg}</div>`);
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hwp-pdf-'));
  const html = path.join(dir, 'print.html');
  fs.writeFileSync(html, `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${fontCss()}
@page{size:${wmm}mm ${hmm}mm;margin:0}html,body{margin:0}
.pg{width:${wmm}mm;height:${hmm}mm;overflow:hidden;break-after:page}.pg:last-child{break-after:auto}
.pg svg{width:${wmm}mm;height:${hmm}mm;display:block}</style></head><body>${pages.join('')}</body></html>`);
  try {
    runChrome(['--no-pdf-header-footer', `--print-to-pdf=${path.resolve(outPdf)}`, '--virtual-time-budget=10000', pathToFileURL(html).href]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return outPdf;
}
