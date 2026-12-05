#!/usr/bin/env node
// 마크다운(+맨 위 설정)을 한글 HWP(또는 HWPX) 파일로 만든다.
// 사용법:  node md2hwp.mjs 입력.md [-o 출력.hwp|.hwpx] [--max-pages N] [--render 폴더] [--base-dir 그림기준폴더] [--no-keep]
// 지원 문법과 설정: ../references/markdown-format.md
import fs from 'fs';
import path from 'path';
import { loadRhwp, parseArgs, loadImage, renderPages, mm2hu, hu2mm } from './lib.mjs';

const args = parseArgs(process.argv.slice(2), ['no-keep']);
const input = args._[0];
if (!input) {
  console.error('사용법: node md2hwp.mjs 입력.md [-o 출력.hwp|.hwpx] [--max-pages N] [--render 폴더] [--base-dir 폴더] [--no-keep]');
  process.exit(1);
}
const outPath = path.resolve(args.out || input.replace(/\.(md|markdown|txt)$/i, '') + '.hwp');
const baseDir = path.resolve(args['base-dir'] || path.dirname(path.resolve(input)));
const warnings = [];

// ---------- 1. 마크다운 읽기 ----------
const src = fs.readFileSync(input, 'utf8').replace(/\r\n?/g, '\n').replace(/^﻿/, '');
const [fm, body] = (() => {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(src);
  if (!m) return [{}, src];
  const o = {};
  for (const line of m[1].split('\n')) {
    const mm = /^\s*([A-Za-z_]+)\s*:\s*(.*?)\s*$/.exec(line);
    if (mm) o[mm[1]] = mm[2].replace(/\s+#.*$/, '').replace(/^["']|["']$/g, '');
  }
  return [o, src.slice(m[0].length)];
})();

const O = {
  font: fm.font || '함초롬돋움',
  size: +fm.size || 11, // 본문 pt
  compact: /^(true|yes|1|on)$/i.test(fm.compact || ''), // 한 장짜리용: 문단 사이 간격을 좁힘
  lineSpacing: +fm.line_spacing || (/^(true|yes|1|on)$/i.test(fm.compact || '') ? 145 : 160), // %
  color: fm.color || '#222222', // 본문 글자색
  accent: fm.accent || fm.color || '#222222', // ## 제목 색
  titleColor: fm.title_color || fm.color || '#222222', // # 제목 색
  boldColor: fm.bold_color || null, // 굵은 글씨 색 (rhwp 사이트는 함초롬 글꼴 굵게를 얇게 그려서, 색을 주면 강조가 보인다)
  imageWidth: fm.image_width ? +String(fm.image_width).replace(/mm$/i, '') : null, // 그림 기본 폭(mm)
  margins: fm.margins || null, // "20" | "20 25" (위아래 좌우) | "20 15 25 25" (위 아래 왼쪽 오른쪽), mm
  headerFill: fm.table_header_fill || '#F2F2F2',
  bullet: fm.bullet || '•',
  // 쪽 번호: true/center → 아래 가운데 "- 1 -", right → 아래 오른쪽 "1"
  pageNumbers: /^(true|yes|1|on|center)$/i.test(fm.page_numbers || '') ? 'center' : /^right$/i.test(fm.page_numbers || '') ? 'right' : null,
  header: fm.header || null, // 머리말 글자 (모든 쪽, 오른쪽 정렬, 작은 회색)
  footer: fm.footer || null, // 꼬리말 글자 (모든 쪽, 왼쪽 정렬 — 가운데 쪽 번호와 겹치지 않게)
};

const isSpecial = (l) => /^\s*(#{1,6}\s|!\[|\||[-*+]\s|\d+[.)]\s|>|<!--|<sub>)/i.test(l) || /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l) || /^\\(newpage|pagebreak)\s*$/.test(l.trim());

function parseTable(rows) {
  const split = (r) => r.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
  let header = false, align = [], cells;
  if (rows.length >= 2 && /^\|?[\s:|-]+\|?$/.test(rows[1].trim()) && rows[1].includes('-')) {
    header = true;
    align = split(rows[1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : 'left'));
    cells = [split(rows[0]), ...rows.slice(2).map(split)];
  } else cells = rows.map(split);
  const cols = Math.max(...cells.map((r) => r.length));
  cells = cells.map((r) => [...r, ...Array(cols - r.length).fill('')]);
  return { kind: 'table', header, align, rows: cells, cols };
}

function parseBlocks(text) {
  const lines = text.split('\n');
  const blocks = [];
  let pendingBreak = false, pendingAlign = null;
  const push = (b) => {
    if (pendingBreak) { b.pageBreak = true; pendingBreak = false; }
    if (pendingAlign) { b.align = pendingAlign; pendingAlign = null; }
    blocks.push(b);
  };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i], line = raw.trim();
    if (!line) continue;
    let m;
    if (/^<!--\s*(pagebreak|page-break|newpage)\s*-->$/i.test(line) || /^\\(newpage|pagebreak)$/.test(line)) { pendingBreak = true; continue; }
    if ((m = /^<!--\s*(center|right|left)\s*-->$/i.exec(line))) { pendingAlign = m[1].toLowerCase(); continue; }
    if (/^<!--/.test(line)) { while (i < lines.length && !lines[i].includes('-->')) i++; continue; }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) continue; // 가로줄은 무시 (쪽 나눔은 <!-- pagebreak -->)
    if ((m = /^(#{1,6})\s+(.*)$/.exec(line))) { push({ kind: 'h' + Math.min(m[1].length, 4), text: m[2].replace(/\s+#+\s*$/, '') }); continue; }
    if ((m = /^!\[([^\]]*)\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+["']([^"']*)["'])?\s*\)$/.exec(line))) {
      push({ kind: 'pic', alt: m[1], src: m[2].replace(/^<|>$/g, ''), title: m[3] || '' }); continue;
    }
    if ((m = /^<sub>([\s\S]*)<\/sub>$/i.exec(line))) { push({ kind: 'caption', text: m[1] }); continue; }
    if (line.startsWith('|')) {
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(lines[i++]);
      i--;
      push(parseTable(rows));
      continue;
    }
    const lead = raw.replace(/\t/g, '    ').match(/^ */)[0].length;
    if ((m = /^\s*[-*+]\s+(.*)$/.exec(raw))) {
      const b = { kind: 'bullet', level: lead >= 2 ? 1 : 0, text: m[1] };
      while (i + 1 < lines.length && /^\s{2,}\S/.test(lines[i + 1]) && !isSpecial(lines[i + 1])) b.text += ' ' + lines[++i].trim();
      push(b); continue;
    }
    if ((m = /^\s*(\d+)[.)]\s+(.*)$/.exec(raw))) {
      const b = { kind: 'num', level: lead >= 2 ? 1 : 0, num: m[1], text: `${m[1]}. ${m[2]}` };
      while (i + 1 < lines.length && /^\s{2,}\S/.test(lines[i + 1]) && !isSpecial(lines[i + 1])) b.text += ' ' + lines[++i].trim();
      push(b); continue;
    }
    if (line.startsWith('>')) {
      const parts = [line.replace(/^>\s?/, '')];
      while (i + 1 < lines.length && lines[i + 1].trim().startsWith('>')) parts.push(lines[++i].trim().replace(/^>\s?/, ''));
      push({ kind: 'quote', text: parts.join(' ').trim() }); continue;
    }
    const parts = [line];
    while (i + 1 < lines.length && lines[i + 1].trim() && !isSpecial(lines[i + 1])) parts.push(lines[++i].trim());
    push({ kind: 'para', text: parts.join(' ') });
  }
  return blocks;
}

// **굵게**, *기울임*, `코드`, [링크](주소) → 글자 + 서식 구간(UTF-16 위치)
function inline(s0) {
  const s = s0.replace(/<br\s*\/?>/gi, ' ').replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/<\/?(sub|sup|span|u|small|b|strong|i|em)\b[^>]*>/gi, '');
  let plain = ''; const runs = [];
  let bold = -1, ital = -1;
  for (let i = 0; i < s.length;) {
    if (s[i] === '\\' && /[\\`*_[\]#|<>~-]/.test(s[i + 1] || '')) { plain += s[i + 1]; i += 2; continue; }
    if (s.startsWith('**', i) || s.startsWith('__', i)) {
      if (bold >= 0) { runs.push({ s: bold, e: plain.length, bold: true }); bold = -1; } else bold = plain.length;
      i += 2; continue;
    }
    if (s[i] === '*' && (ital >= 0 || /\S/.test(s[i + 1] || ''))) {
      if (ital >= 0) { runs.push({ s: ital, e: plain.length, italic: true }); ital = -1; } else ital = plain.length;
      i++; continue;
    }
    if (s[i] === '`') { const j = s.indexOf('`', i + 1); if (j > i) { plain += s.slice(i + 1, j); i = j + 1; continue; } }
    plain += s[i++];
  }
  return { plain, runs: runs.filter((r) => r.e > r.s) };
}

const blocks = parseBlocks(body);
for (const b of blocks) {
  if (b.kind === 'pic') {
    const file = path.resolve(baseDir, decodeURI(b.src));
    if (/^https?:/i.test(b.src) || !fs.existsSync(file)) {
      warnings.push(`그림을 찾지 못해 글자로 남김: ${b.src}`);
      Object.assign(b, { kind: 'caption', text: `[그림: ${b.alt || b.src}]` });
    } else {
      try { b.img = loadImage(file); } catch (e) {
        warnings.push(String(e.message || e));
        Object.assign(b, { kind: 'caption', text: `[그림: ${b.alt || b.src}]` });
      }
    }
  }
  if (b.kind === 'table') b.cellInl = b.rows.map((r) => r.map(inline));
  const inl = b.text !== undefined ? inline(b.text) : { plain: '', runs: [] };
  b.plain = inl.plain; b.runs = inl.runs;
  // "**메인**"처럼 짧은 줄 전체가 굵게면 작은 제목(h4)으로 본다 → 다음 내용과 같은 쪽에 붙는다.
  if (b.kind === 'para' && b.plain.length <= 40 && b.runs.length === 1 && b.runs[0].bold && b.runs[0].s === 0 && b.runs[0].e === b.plain.length) {
    b.kind = 'h4'; b.runs = [];
  }
}
if (!blocks.length) { console.error('내용이 비어 있어요.'); process.exit(1); }

// ---------- 2. 문서 만들기 ----------
const { HwpDocument } = await loadRhwp();
const doc = HwpDocument.createEmpty();
doc.createBlankDocument(); // 한글 2010 빈 문서 양식 (A4, 함초롬 글꼴)
const ok = (r, what) => { const j = JSON.parse(r); if (j.ok === false) throw new Error(`${what}: ${r}`); return j; };

if (O.margins) {
  const v = String(O.margins).split(/[\s,]+/).filter(Boolean).map(Number);
  const [t, b, l, r] = v.length === 1 ? [v[0], v[0], v[0], v[0]] : v.length === 2 ? [v[0], v[0], v[1], v[1]] : v;
  ok(doc.setPageDef(0, JSON.stringify({ marginTop: mm2hu(t), marginBottom: mm2hu(b), marginLeft: mm2hu(l), marginRight: mm2hu(r) })), '여백');
}
const page = JSON.parse(doc.getPageDef(0));
const TW = page.width - page.marginLeft - page.marginRight; // 본문 폭 (HWPUNIT)
const BH = page.height - page.marginTop - page.marginBottom - page.marginHeader - page.marginFooter; // 본문 높이

// 문단을 먼저 모두 만든다 (그림·표 자리는 빈 문단)
blocks.forEach((b, i) => {
  if (i > 0) ok(doc.splitParagraph(0, i - 1, blocks[i - 1].plain.length), `문단 나누기 ${i}`);
  if (b.plain) ok(doc.insertText(0, i, 0, b.plain), `글자 넣기 ${i}`);
});

// ---------- 3. 서식 ----------
const fontId = doc.findOrCreateFontId(O.font);
const bulletIds = [doc.ensureDefaultBullet(O.bullet), doc.ensureDefaultBullet('◦')];
const S = Math.round(O.size * 100); // 글자 크기 단위: 1/100pt
// 문단 간격·여백 단위: HWP 내부값(1pt = 200). 반드시 짝수 — 홀수(예: -2457)를 주면 rhwp가 내어쓰기·왼쪽 여백을
// 엉뚱하게(약 48pt 더) 밀어 버린다. 그래서 0.5pt 단위로 반올림해 늘 짝수가 되게 한다.
const P = (pt) => Math.round(pt * 100) * 2;
const V = (pt) => P(pt * (O.compact ? 0.55 : 1)); // 문단 위아래 간격 (compact면 좁게)

const charOf = {
  h1: { fontSize: Math.round(S * 1.75), bold: true, textColor: O.titleColor },
  h2: { fontSize: Math.round(S * 1.3), bold: true, textColor: O.accent },
  h3: { fontSize: Math.round(S * 1.12), bold: true, textColor: O.color },
  h4: { fontSize: S, bold: true, textColor: O.color },
  para: { fontSize: S, textColor: O.color },
  bullet: { fontSize: S, textColor: O.color },
  num: { fontSize: S, textColor: O.color },
  quote: { fontSize: S, textColor: '#555555' },
  caption: { fontSize: Math.max(800, Math.round(S * 0.78)), textColor: '#888888' },
};
const numIndentPt = (num) => O.size * (0.55 * String(num).length + 0.76); // "12. " 폭 근사 (서식을 넣은 뒤 실제로 재서 고친다)

function paraOf(b, i) {
  const ls = O.lineSpacing;
  const first = i === 0;
  let p;
  switch (b.kind) {
    case 'h1': p = { alignment: 'left', spacingBefore: first ? 0 : V(10), spacingAfter: V(6), lineSpacing: 130, keepWithNext: true }; break;
    case 'h2': p = { alignment: 'left', spacingBefore: first ? 0 : V(12), spacingAfter: V(4), lineSpacing: 130, keepWithNext: true }; break;
    case 'h3': p = { alignment: 'left', spacingBefore: first ? 0 : V(8), spacingAfter: V(3), lineSpacing: 140, keepWithNext: true }; break;
    case 'h4': p = { alignment: 'left', spacingBefore: first ? 0 : V(6), spacingAfter: V(2), lineSpacing: ls, keepWithNext: true }; break;
    // 글머리표 정의가 한/글 기본값 '자동 내어쓰기'라서 둘째 줄은 저절로 기호 뒤 글자에 맞춰진다.
    // 여기에 내어쓰기(indent)를 더 주면 그만큼 둘째 줄이 오른쪽으로 밀리므로 0으로 둔다.
    // 둘째 단계 기호는 첫 단계 글자 시작(기호 + 간격 ≈ 글자 크기의 1.5배) 아래에 오게 한다.
    case 'bullet': p = { alignment: 'left', spacingBefore: 0, spacingAfter: V(2), lineSpacing: ls, headType: 'Bullet', numberingId: bulletIds[b.level], marginLeft: P(12 + 1.5 * O.size * b.level), indent: 0 }; break;
    case 'num': p = { alignment: 'left', spacingBefore: 0, spacingAfter: V(3), lineSpacing: ls, marginLeft: P(12 + 14 * b.level), indent: -P(numIndentPt(b.num)) }; break;
    case 'quote': p = { alignment: 'left', spacingBefore: V(2), spacingAfter: V(6), lineSpacing: ls, marginLeft: P(12) }; break;
    case 'caption': p = { alignment: 'center', spacingBefore: V(2), spacingAfter: V(8), lineSpacing: 130 }; break;
    case 'pic': p = { alignment: 'center', spacingBefore: V(4), spacingAfter: blocks[i + 1]?.kind === 'caption' ? 0 : V(6), lineSpacing: 100 }; break;
    case 'table': p = { alignment: 'center', spacingBefore: V(4), spacingAfter: V(8), lineSpacing: 100 }; break;
    default: p = { alignment: 'justify', spacingBefore: 0, spacingAfter: V(6), lineSpacing: ls };
  }
  if (b.align) p.alignment = b.align;
  if (b.pageBreak) p.pageBreakBefore = true;
  return p;
}

const runProps = (r) => ({ ...(r.bold ? { bold: true } : {}), ...(r.italic ? { italic: true } : {}), ...(r.bold && O.boldColor ? { textColor: O.boldColor } : {}) });

blocks.forEach((b, i) => {
  ok(doc.applyParaFormat(0, i, JSON.stringify(paraOf(b, i))), `문단 서식 ${i}`);
  if (!b.plain) return;
  ok(doc.applyCharFormat(0, i, 0, b.plain.length, JSON.stringify({ fontId, ...(charOf[b.kind] || charOf.para) })), `글자 서식 ${i}`);
  for (const r of b.runs) ok(doc.applyCharFormat(0, i, r.s, r.e, JSON.stringify(runProps(r))), `굵게/기울임 ${i}`);
});

// 번호 목록: "1. " 다음 글자가 실제로 놓인 자리를 재서, 둘째 줄부터 그 자리에 맞춘다(내어쓰기).
// getCursorRect의 x는 96dpi 픽셀이라 0.75를 곱하면 pt.
blocks.forEach((b, i) => {
  if (b.kind !== 'num') return;
  const pre = String(b.num).length + 2;
  const x0 = JSON.parse(doc.getCursorRect(0, i, 0)).x, x1 = JSON.parse(doc.getCursorRect(0, i, pre)).x;
  if (x1 > x0) ok(doc.applyParaFormat(0, i, JSON.stringify({ indent: -P((x1 - x0) * 0.75) })), `번호 내어쓰기 ${i}`);
});

// 머리말·꼬리말(모든 쪽, apply_to 0 = 양 쪽)과 쪽 번호
const headerFooter = (isHeader, text, alignment) => {
  const { plain } = inline(text);
  if (!plain) return;
  const what = isHeader ? '머리말' : '꼬리말';
  ok(doc.createHeaderFooter(0, isHeader, 0), what);
  ok(doc.insertTextInHeaderFooter(0, isHeader, 0, 0, 0, plain), `${what} 글자`);
  ok(doc.applyParaFormatInHf(0, isHeader, 0, 0, JSON.stringify({ alignment })), `${what} 정렬`);
  ok(doc.applyCharFormatInHeaderFooter(0, isHeader, 0, 0, 0, 0, plain.length, JSON.stringify({ fontId, fontSize: Math.round(S * 0.8), textColor: '#888888' })), `${what} 서식`);
};
if (O.header) headerFooter(true, O.header, 'right');
if (O.footer) headerFooter(false, O.footer, 'left');
// position 5 = 아래 가운데, 6 = 아래 오른쪽 / format 0 = 1,2,3 / dash = "- 1 -"
if (O.pageNumbers) ok(doc.setPageNumberPosition(0, O.pageNumbers === 'right' ? 6 : 5, 0, O.pageNumbers === 'center'), '쪽 번호');

// ---------- 4. 그림 · 표 ----------
let nPics = 0, nTables = 0;
blocks.forEach((b, i) => {
  if (b.kind === 'pic') {
    const t = b.title || '';
    let w = mm2hu(O.imageWidth || 120); // 기본 120mm (본문 폭보다 넓으면 본문 폭)
    const mmM = /(\d+(?:\.\d+)?)\s*mm/i.exec(t), pctM = /(\d+(?:\.\d+)?)\s*%/.exec(t);
    if (mmM) w = mm2hu(+mmM[1]); else if (pctM) w = Math.round((TW * +pctM[1]) / 100);
    w = Math.min(w, TW);
    let h = Math.round((w * b.img.h) / b.img.w);
    const maxH = Math.round(BH * 0.6);
    if (h > maxH) { w = Math.round((w * maxH) / h); h = maxH; }
    const r = ok(doc.insertPictureEx(JSON.stringify({
      sectionIdx: 0, paraIdx: i, charOffset: 0, width: w, height: h,
      naturalWidthPx: b.img.w, naturalHeightPx: b.img.h, extension: b.img.ext, description: b.alt || '',
    }), b.img.bytes), `그림 ${b.src}`);
    // 본문에 넣은 그림은 기본이 '종이 기준 위치(떠 있음)'라서 '글자처럼 취급'으로 바꿔야 본문 흐름에 들어간다.
    ok(doc.setPictureProperties(0, i, r.controlIdx, JSON.stringify({ treatAsChar: true })), `그림 배치 ${b.src}`);
    b.done = `${hu2mm(w)}x${hu2mm(h)}mm`;
    nPics++;
  }
  if (b.kind === 'table') {
    // 열 너비: 글자 수(한글 2, 그 밖 1)에 비례, 너무 좁거나 넓지 않게
    const tableW = TW - 600;
    const widthOf = (str) => [...str].reduce((a, ch) => a + (ch.codePointAt(0) > 0x2000 ? 2 : 1), 0);
    const want = Array.from({ length: b.cols }, (_, c) => Math.min(40, Math.max(6, ...b.cellInl.map((r) => widthOf(r[c].plain)))));
    const sum = want.reduce((a, v) => a + v, 0);
    const colWidths = want.map((v) => Math.floor((tableW * v) / sum));
    colWidths[colWidths.length - 1] += tableW - colWidths.reduce((a, v) => a + v, 0);
    const r = ok(doc.createTableEx(JSON.stringify({ sectionIdx: 0, paraIdx: i, charOffset: 0, rowCount: b.rows.length, colCount: b.cols, treatAsChar: true, colWidths })), '표 만들기');
    const ci = r.controlIdx;
    const cellSize = Math.round(S * 0.95);
    b.cellInl.forEach((row, ri) => row.forEach((cell, cj) => {
      const idx = ri * b.cols + cj;
      const isHead = b.header && ri === 0;
      if (cell.plain) {
        ok(doc.insertTextInCell(0, i, ci, idx, 0, 0, cell.plain), `표 글자 ${ri},${cj}`);
        ok(doc.applyCharFormatInCell(0, i, ci, idx, 0, 0, cell.plain.length, JSON.stringify({ fontId, fontSize: cellSize, textColor: O.color, ...(isHead ? { bold: true } : {}) })), '표 글자 서식');
        for (const run of cell.runs) ok(doc.applyCharFormatInCell(0, i, ci, idx, 0, run.s, run.e, JSON.stringify(runProps(run))), '표 굵게');
      }
      ok(doc.applyParaFormatInCell(0, i, ci, idx, 0, JSON.stringify({ alignment: isHead ? 'center' : (b.align[cj] || 'left'), lineSpacing: 130 })), '표 문단 서식');
      if (isHead) ok(doc.setCellProperties(0, i, ci, idx, JSON.stringify({ fillType: 'solid', fillColor: O.headerFill })), '표 머리 음영');
    }));
    nTables++;
  }
});

// ---------- 5. 쪽 끝에 홀로 남는 제목·그림·한두 줄 막기 ----------
// rhwp 조판은 '다음 문단과 함께'·'문단 보호'를 따르지 않는다. 그래서 직접 확인해서 고친다.
//  (가) 제목(또는 캡션이 딸린 그림)이 다음 블록과 다른 쪽에 놓이면 → 그 제목 묶음 앞에서 쪽을 나눈다.
//  (나) 짧은 문단(220자 이하)이 두 쪽에 걸치면 → 바로 앞의 제목·그림과 함께 다음 쪽으로 보낸다.
// 이미 쪽 맨 위에 있는 묶음은 옮겨도 소용없으니 둔다. --no-keep 으로 끌 수 있다.
let autoBreaks = 0;
if (!args['no-keep']) {
  const sticky = (k) => /^h[1-4]$/.test(blocks[k].kind) || (blocks[k].kind === 'pic' && blocks[k + 1]?.kind === 'caption');
  const pageOf = (k) => JSON.parse(doc.getPageOfPosition(0, k)).page;
  const endPageOf = (k) => (blocks[k].plain ? JSON.parse(doc.getCursorRect(0, k, blocks[k].plain.length)).pageIndex : pageOf(k));
  const shortText = (k) => ['para', 'num', 'bullet', 'quote', 'caption'].includes(blocks[k].kind) && blocks[k].plain.length > 0 && blocks[k].plain.length <= 220;
  for (let guard = 0; guard < 80; guard++) {
    let changed = false;
    for (let i = 0; i < blocks.length && !changed; i++) {
      const a = i < blocks.length - 1 && sticky(i) && pageOf(i) !== pageOf(i + 1);
      const b = !a && shortText(i) && endPageOf(i) !== pageOf(i);
      if (!a && !b) continue;
      const p = pageOf(i);
      let j = i;
      while (j > 0 && (sticky(j - 1) || (b && blocks[j - 1].kind === 'pic')) && pageOf(j - 1) === p) j--;
      if (j === 0 || blocks[j].pageBreak || pageOf(j - 1) !== pageOf(j)) continue;
      ok(doc.applyParaFormat(0, j, JSON.stringify({ pageBreakBefore: true })), '자동 쪽 나눔');
      blocks[j].pageBreak = true; autoBreaks++; changed = true;
    }
    if (!changed) break;
  }
}

// ---------- 6. 저장 + 다시 열어 확인 ----------
const bytes = /\.hwpx$/i.test(outPath) ? doc.exportHwpx() : doc.exportHwp();
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, bytes);
const re = new HwpDocument(new Uint8Array(fs.readFileSync(outPath)));
const pages = re.pageCount();
const report = {
  output: outPath, pages, paragraphs: re.getParagraphCount(0), pictures: nPics, tables: nTables, autoPageBreaks: autoBreaks,
  page: `${hu2mm(page.width)}x${hu2mm(page.height)}mm, 여백 위${hu2mm(page.marginTop)} 아래${hu2mm(page.marginBottom)} 왼${hu2mm(page.marginLeft)} 오른${hu2mm(page.marginRight)}mm`,
  font: O.font, size: O.size, warnings,
};
if (args.render) report.render = renderPages(re, path.resolve(args.render));
console.log(JSON.stringify(report, null, 2));
if (args['max-pages'] && pages > +args['max-pages']) {
  console.error(`⚠ ${pages}쪽이에요 (목표 ${args['max-pages']}쪽 이하). 내용을 줄이거나 그림을 작게(image_width) 하세요.`);
  process.exit(3);
}
