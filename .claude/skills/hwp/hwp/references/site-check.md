# rhwp 사이트에서 확인하기

https://edwardkim.github.io/rhwp/ (rhwp-studio)는 md2hwp와 **같은 엔진(rhwp 0.9.1 WASM)** 을 브라우저에서 돌리는 한글 뷰어·편집기다.
파일은 브라우저 안에서 열리고, 쪽 나눔도 로컬 계산과 같게 나온다. 사용자가 "사이트에서 확인"을 원하거나 남에게 줄 문서일 때 연다.

## 왜 Playwright인가

- 내장 브라우저 창(`mcp__Claude_Browser__*`)은 파일을 올릴 수 없다.
- 사이트의 **파일 > 열기**는 `showOpenFilePicker`를 써서 파일 선택 창(모달)이 Playwright에 잡히지 않는다
  (`browser_file_upload`가 "no related modal state"로 실패).
- 대신 숨은 `<input type="file" id="file-input">`에 `setInputFiles`로 바로 넣는다.

## 순서

1. `mcp__playwright__browser_navigate` → `https://edwardkim.github.io/rhwp/`
2. `mcp__playwright__browser_run_code_unsafe`로 아래 코드를 실행한다(파일·스크린샷 경로는 **절대 경로**).
   스크린샷은 프로젝트의 `.playwright-mcp/` 아래에만 저장할 수 있다(그 밖은 허용 경로가 아니라 실패).

```js
async (page) => {
  await page.setViewportSize({ width: 1200, height: 1300 });   // 여러 쪽이면 height = 쪽 수 × 1133 + 200
  await page.waitForTimeout(1500);
  await page.locator('#file-input').setInputFiles('/절대/경로/문서.hwp');
  // '로컬 글꼴 감지' 창: 로컬 글꼴 접근 권한을 주지 않고 '대체 글꼴로 보기'를 누른다
  const btn = page.getByText('대체 글꼴로 보기');
  let fontDialog = false;
  try { await btn.waitFor({ state: 'visible', timeout: 8000 }); await btn.click(); fontDialog = true; } catch {}
  await page.waitForFunction(() => !/초기화 중|로딩/.test(document.querySelector('#sb-message')?.innerText || ''), null, { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2000);
  const status = await page.evaluate(() => (document.querySelector('footer, .status-bar, #status-bar')?.innerText || '').replace(/\s+/g, ' '));
  await page.screenshot({ path: '/절대/경로/프로젝트/.playwright-mcp/site-p1.png', clip: { x: 213, y: 150, width: 795, height: 1123 } });
  return { title: await page.title(), status, fontDialog };
}
```

3. 결과의 `status`에서 쪽 수를 확인한다. 정상이면 `1 / 4 쪽 … 문서.hwp — 4페이지 (162ms)`처럼 나온다.
   로컬에서 md2hwp가 알려 준 쪽 수와 같아야 한다.
4. 스크린샷을 Read로 열어 로컬 렌더(`--render`의 page-N.png)와 비교한다.
   - 1200px 폭에서 1쪽 영역은 대략 x 213~1008, y 150~1273. 쪽 사이는 회색 10px 간격.
   - 여러 쪽은 뷰포트를 키워 한 번에 찍거나, `clip`의 y를 1133씩 늘려 쪽마다 찍는다.
5. 필요하면 `mcp__playwright__browser_console_messages`(또는 `.playwright-mcp/console-*.log`)에서 오류를 본다.
   정상 기록은 `[WasmBridge] WASM 초기화 완료 (rhwp 0.9.1)`, `[CanvasView] N/N페이지 로드`.
6. **정리:** `mcp__playwright__browser_close`로 닫고, 프로젝트의 `.playwright-mcp/` 폴더(스크린샷·로그)를 지운다.

## 사이트에서 보이는 차이 (파일 문제 아님)

- **함초롬 글꼴의 굵게가 얇게 보인다.** 사이트의 웹폰트가 보통 굵기 하나뿐이라서다. 툴바의 '굵게'는 켜져 있다.
  강조가 사이트에서도 보여야 하면 원고에 `bold_color`를 준다. 로컬 PNG 렌더도 같고, `--pdf`로 뽑은 PDF에서는 굵게 보인다.
- 한컴 전용 글꼴(HY견고딕 등)은 사이트에 없어 대체 글꼴로 보인다.
- 시작할 때 '파일 로딩 50%'에서 멈춰 있으면 '로컬 글꼴 감지' 창이 떠 있는 것이다 → '대체 글꼴로 보기'.
