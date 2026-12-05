# rhwp API로 직접 만들기

마크다운으로 안 되는 배치(셀 병합, 글상자, 쪽마다 다른 머리말 등)는 `@rhwp/core`(0.9.1)를 Node에서 직접 쓴다.
`scripts/md2hwp.mjs`가 그대로 동작하는 예제다. 전체 함수와 설명(한국어 주석 포함)은
`$SKILL_DIR/node_modules/@rhwp/core/rhwp.d.ts`에 있다 — 처음 쓰는 함수는 거기서 시그니처를 확인한다.

## 시작하기

```js
import { loadRhwp, mm2hu } from '<SKILL_DIR>/scripts/lib.mjs'; // WASM 초기화 + measureTextWidth 준비
const { HwpDocument } = await loadRhwp();
const doc = HwpDocument.createEmpty();
doc.createBlankDocument();            // 한글 2010 빈 문서: A4, 여백 좌우30 위20 아래15 머리말·꼬리말15mm, 함초롬 글꼴
// 기존 파일 열기: new HwpDocument(new Uint8Array(fs.readFileSync('a.hwp')))  (.hwpx도 된다)
```

대부분의 함수는 JSON 문자열을 돌려준다. `{"ok":false,...}`면 실패이니 늘 확인한다(md2hwp의 `ok()` 참고).
`getPageText`·`getTextFileUnicode`는 JSON으로 감싼 문자열(`"…\r\n…"`)을, `getTextRange`는 그냥 문자열을 돌려준다.

## 단위 — 가장 헷갈리는 부분

| 어디에 | 단위 | 예 |
|---|---|---|
| 쪽 크기·여백(`setPageDef`), 그림 `width`/`height`, 표 `colWidths` | HWPUNIT: 1인치 = 7200, 1mm ≈ 283.46 | `mm2hu(120)` = 34016 |
| 문단 `marginLeft`·`indent`·`spacingBefore`·`spacingAfter` | 1pt = 200 (HWPUNIT의 2배) — **반드시 짝수** | 12pt → 2400 |
| 글자 `fontSize` | 1/100 pt | 11pt → 1100 |
| 문단 `lineSpacing` | % | 160 |
| `getCursorRect`·`renderPageSvg`·`getParaPropertiesAt`의 값 | 96dpi 픽셀 (×0.75 = pt) | 16px = 12pt |

**홀수 함정:** 문단 여백·들여쓰기에 홀수(예: -2457)를 주면 rhwp가 그 문단을 약 48pt 더 오른쪽으로 민다
(`getParaPropertiesAt`은 정상처럼 보여서 알아채기 어렵다). md2hwp는 `Math.round(pt * 100) * 2`로 늘 짝수를 만든다.

## 만드는 순서

1. **문단을 먼저 다 만든다:** `splitParagraph(0, i-1, 앞문단길이)`로 새 문단을 만들고 `insertText(0, i, 0, 글)`.
   그림·표 자리는 빈 문단으로 둔다. 글자 위치는 JS 문자열 위치(UTF-16)로 썼고 한글·기호는 문제없었다(이모지는 확인 안 함).
2. **서식:** `applyParaFormat(0, i, json)`, `applyCharFormat(0, i, 시작, 끝, json)`.
3. **그림·표**를 빈 문단의 0번 위치에 넣는다.
4. **쪽 확인:** `pageCount()`, `getPageOfPosition(0, i)` → `{"ok":true,"page":N}`,
   `getCursorRect(0, i, 위치)` → `{pageIndex, x, y, height}`. 줄이 바뀌는 위치를 주면 앞 줄 끝 좌표가 나온다.
5. **저장:** `exportHwp()`(HWP 5.0) 또는 `exportHwpx()` → Uint8Array. 저장한 파일을 다시 열어 `pageCount()`로 확인한다.

## 글자 서식 (`applyCharFormat`)

`{ fontId, fontSize, bold, italic, textColor: '#RRGGBB' }`
- 글꼴은 **`fontId`** 로 준다: `const fontId = doc.findOrCreateFontId('함초롬돋움')`.
  `fontFamily` 키는 오류 없이 무시되어 템플릿 기본(함초롬바탕)으로 남는다.
- 확인: `getCharPropertiesAt(0, i, 위치)`.

## 문단 서식 (`applyParaFormat`)

`{ alignment: 'left'|'center'|'right'|'justify', lineSpacing, spacingBefore, spacingAfter, marginLeft, indent, pageBreakBefore, headType, numberingId }`
- **내어쓰기:** `indent`가 음수면 첫 줄은 `marginLeft`, 둘째 줄부터 `marginLeft + |indent|`에서 시작한다.
  번호를 글자로 쓴 목록은 "1. " 뒤 글자 위치를 `getCursorRect`로 재서 `indent`로 주면 정확히 맞는다(md2hwp가 그렇게 한다).
- **글머리표:** `headType: 'Bullet', numberingId: doc.ensureDefaultBullet('•')`. 기본 정의가 한/글의 '자동 내어쓰기'라서
  기호는 `marginLeft`에, 글자는 그 뒤에 놓이고 둘째 줄도 글자에 맞춰진다. 여기에 `indent`를 더 주면 그만큼 둘째 줄이 밀리니 0으로 둔다.
  모양을 바꾸려면 `createBullet(json)`(rhwp.d.ts 주석 참고).
- `keepWithNext`·`keepLines`는 저장은 되지만 **rhwp 조판이 따르지 않는다** → 쪽을 확인해서 `pageBreakBefore`를 직접 넣는다.
- 확인: `getParaPropertiesAt(0, i)` (픽셀 단위로 나온다).

## 그림

```js
const r = JSON.parse(doc.insertPictureEx(JSON.stringify({
  sectionIdx: 0, paraIdx: i, charOffset: 0, width: mm2hu(100), height: mm2hu(56),
  naturalWidthPx: 1536, naturalHeightPx: 864, extension: 'jpg', description: '설명',
}), bytes));                                   // bytes: Uint8Array
doc.setPictureProperties(0, i, r.controlIdx, JSON.stringify({ treatAsChar: true }));
```
- `insertPictureEx`로 넣은 그림은 '종이 기준'으로 떠서 **쪽 왼쪽 위에 겹쳐 보인다.** `treatAsChar: true`로 바꿔야 문단 흐름에 들어간다.
- 컨트롤 번호는 꼭 돌려받은 `controlIdx`를 쓴다. 첫 문단에는 구역·단 정의 조판 부호가 먼저 있어서 2번부터 시작한다
  (0을 쓰면 `지정된 컨트롤이 그림이 아닙니다`).

## 표

```js
const t = JSON.parse(doc.createTableEx(JSON.stringify({ sectionIdx: 0, paraIdx: i, charOffset: 0, rowCount: 3, colCount: 2, treatAsChar: true, colWidths: [8000, 33920] })));
const ci = t.controlIdx, cell = (row, col) => row * 2 + col;   // 셀 번호 = 행 × 열 수 + 열
doc.insertTextInCell(0, i, ci, cell(0, 0), 0, 0, '메인');      // (구역, 문단, 표, 셀, 셀 안 문단, 위치, 글)
doc.applyCharFormatInCell(0, i, ci, cell(0, 0), 0, 0, 2, JSON.stringify({ fontId, bold: true }));
doc.applyParaFormatInCell(0, i, ci, cell(0, 0), 0, JSON.stringify({ alignment: 'center' }));
doc.setCellProperties(0, i, ci, cell(0, 0), JSON.stringify({ fillType: 'solid', fillColor: '#F2F2F2' }));
```
- 표 폭은 `colWidths` 합(HWPUNIT). 본문 폭 = `getPageDef` 의 width − marginLeft − marginRight.
- 셀 병합: `mergeTableCells(0, i, ci, 시작행, 시작열, 끝행, 끝열)` (시그니처만 확인, 아직 써 보지 않음).
- 표 크기 읽기: `getTableDimensions(0, i, ci)`, 셀 글자: `getTextInCell(...)`.

## 쪽 설정 · 머리말 · 쪽 번호

```js
doc.setPageDef(0, JSON.stringify({ marginTop: mm2hu(20), marginLeft: mm2hu(25) }));   // 일부만 줘도 된다
doc.createHeaderFooter(0, true, 0);                       // (구역, 머리말?, 적용: 0 = 양 쪽)
doc.insertTextInHeaderFooter(0, true, 0, 0, 0, '머리말');
doc.applyParaFormatInHf(0, true, 0, 0, JSON.stringify({ alignment: 'right' }));
doc.applyCharFormatInHeaderFooter(0, true, 0, 0, 0, 0, 3, JSON.stringify({ fontId, fontSize: 900, textColor: '#888888' }));
doc.setPageNumberPosition(0, 5, 0, true);                 // 5 = 아래 가운데, 6 = 아래 오른쪽 / 0 = 1,2,3 / true = "- 1 -"
```
(md2hwp의 `header`·`footer`·`page_numbers` 설정이 이 호출들이다. 렌더와 다시 열기로 확인함.)

## 읽기

- 문서 전체 글자(표 안 포함): `getTextFileUnicode()` → JSON 문자열
- 쪽별 본문 글자(표 안 제외): `getPageText(p)` → JSON 문자열
- 정보: `getDocumentInfo()`(버전, 글꼴, 암호), `getPageDef(0)`, `getControls()`(그림·표 위치), `getStructure('auto')`(개요)
- 그리기: `renderPageSvg(p)` → SVG 문자열 (글꼴은 이름으로만 들어가므로 함초롬 웹폰트를 붙여야 사이트와 같게 보인다 — `lib.mjs`의 `renderPages`/`printPdf`)

## 써 보지 않은 것 (rhwp.d.ts에 있음)

각주 `insertFootnote`, 하이퍼링크 `insertHyperlinkEx`, 글상자·도형 `createShapeControl`, 다단 `setColumnDef`, 쪽 나누기 문자 `insertPageBreak`,
암호 저장 `exportHwpWithPassword`, 스타일 `applyStyle`. 쓰면 반드시 저장 → 다시 열기 → 렌더로 확인한다.
