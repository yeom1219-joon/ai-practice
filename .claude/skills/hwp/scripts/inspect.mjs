#!/usr/bin/env node
// HWP/HWPX 파일을 열어 정보·글자를 보여 주고, 쪽 그림(PNG)이나 PDF를 만든다.
// 사용법:  node inspect.mjs 파일.hwp [--text] [--pages] [--render 폴더] [--pdf 출력.pdf]
//   --text   문서 전체 글자 (표 안 글자 포함, 셀마다 한 줄) — 읽고 요약할 때
//   --pages  쪽마다 본문 글자 (표 안 글자는 빠짐) — 어느 쪽에 무엇이 있는지 볼 때
import fs from 'fs';
import path from 'path';
import { loadRhwp, parseArgs, renderPages, printPdf, hu2mm } from './lib.mjs';

const args = parseArgs(process.argv.slice(2), ['text', 'pages']);
const file = args._[0];
if (!file) {
  console.error('사용법: node inspect.mjs 파일.hwp [--text] [--pages] [--render 폴더] [--pdf 출력.pdf]');
  process.exit(1);
}
const { HwpDocument } = await loadRhwp();
let doc;
try {
  doc = new HwpDocument(new Uint8Array(fs.readFileSync(file)));
} catch (e) {
  console.error(`열지 못했어요: ${e?.message || e}`);
  process.exit(1);
}
// rhwp의 글자 함수는 JSON 문자열("…\r\n…")로 돌려주기도 한다 → 풀어서 줄바꿈을 \n으로
const plainText = (v) => {
  let t = String(v ?? '');
  try { const j = JSON.parse(t); if (typeof j === 'string') t = j; } catch {}
  return t.replace(/\r\n?/g, '\n').trimEnd();
};

const pd = JSON.parse(doc.getPageDef(0));
let info = {};
try { info = JSON.parse(doc.getDocumentInfo()); } catch {}
const pages = doc.pageCount();
console.log(JSON.stringify({
  file: path.resolve(file), version: info.version, pages, sections: info.sectionCount ?? doc.getSectionCount(),
  paper: `${hu2mm(pd.width)}x${hu2mm(pd.height)}mm${pd.landscape ? ' (가로)' : ''}`,
  margins: `위${hu2mm(pd.marginTop)} 아래${hu2mm(pd.marginBottom)} 왼${hu2mm(pd.marginLeft)} 오른${hu2mm(pd.marginRight)}mm`,
  fonts: info.fontsUsed, encrypted: info.encrypted,
}, null, 2));

if (args.text) {
  console.log('\n----- 전체 글자 (표 안 글자 포함) -----');
  console.log(plainText(doc.getTextFileUnicode()));
}
if (args.pages) {
  for (let p = 0; p < pages; p++) {
    console.log(`\n----- ${p + 1}쪽 (본문만, 표 안 글자 제외) -----`);
    console.log(plainText(doc.getPageText(p)));
  }
}
if (args.render) console.log(JSON.stringify({ render: renderPages(doc, path.resolve(args.render)) }, null, 2));
if (args.pdf) console.log(JSON.stringify({ pdf: path.resolve(printPdf(doc, args.pdf)) }));
