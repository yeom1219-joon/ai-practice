// 인스타그램 전용 Playwright 프로필 열기
// 사용법: node open.js 1   또는   node open.js 2
// 프로필 데이터(로그인 쿠키)는 profiles/계정N 폴더에 저장돼서 다음에 열어도 로그인이 유지됩니다.
const path = require('path');
const { chromium } = require('playwright');

const n = process.argv[2] || '1';
const profileDir = path.join(__dirname, 'profiles', `계정${n}`);

(async () => {
  const context = await chromium.launchPersistentContext(profileDir, {
    headless: false,
    viewport: null,
    args: ['--start-maximized'],
  });
  const page = context.pages()[0] || (await context.newPage());
  await page.goto('https://www.instagram.com/');
  console.log(`계정${n} 프로필 열림: ${profileDir}`);
  // 창을 닫으면 스크립트도 끝납니다.
  context.on('close', () => process.exit(0));
})();
