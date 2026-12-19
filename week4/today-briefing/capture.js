// 네이버 오늘 날씨·주식·뉴스 그래픽 캡처 (상단 고정 검색창이 겹치지 않게 전체 페이지에서 잘라 냄)
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const outDir = process.argv[2];
const textDir = process.argv[3];

async function search(page, q) {
  await page.goto('https://search.naver.com/search.naver?query=' + encodeURIComponent(q));
  await page.waitForTimeout(3500);
}

async function shotElement(page, locator, file) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(500);
  const box = await page.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height };
  }, await locator.elementHandle());
  await page.screenshot({ path: path.join(outDir, file), fullPage: true, clip: box });
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'ko-KR' });

  // 1. 날씨
  await search(page, '오늘 날씨');
  await shotElement(page, page.locator('section.cs_weather_new').first(), '01-weather.png');

  // 2. 주식: 주요 증시 지수 + 검색 상위종목
  await search(page, '오늘 주식');
  const stock = page.locator('section.cs_stock_list').first();
  await shotElement(page, stock, '02-stock-indices.png');
  await stock.getByText('국내증시', { exact: true }).first().click();
  await page.waitForTimeout(2500);
  await shotElement(page, page.locator('section.cs_stock_list').first(), '03-stock-top-searched.png');

  // 3. 뉴스: 네이버 뉴스 첫 화면
  await page.goto('https://news.naver.com/');
  await page.waitForTimeout(3500);
  await page.screenshot({ path: path.join(outDir, '04-news-main.png') });

  // 4. 뉴스: 많이 본 뉴스 랭킹
  await page.goto('https://news.naver.com/main/ranking/popularDay.naver');
  await page.waitForTimeout(3500);
  fs.writeFileSync(path.join(textDir, 'news-ranking.txt'), await page.locator('body').innerText());
  await page.screenshot({ path: path.join(outDir, '05-news-ranking.png'), clip: { x: 0, y: 0, width: 1280, height: 1400 }, fullPage: true });

  await browser.close();
})();
