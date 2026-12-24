// 유튜브에서 '오늘 주요 뉴스'를 검색해 오늘 올라온 영상 목록을 JSON으로 저장
// 사용법: node search.js <결과 저장 경로>
const { chromium } = require('playwright');
const fs = require('fs');

const outFile = process.argv[2] || 'search-results.json';
const query = process.argv[3] || '오늘 주요 뉴스';

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'ko-KR' });

  // sp=EgIIAg%3D%3D : 업로드 날짜 '오늘' 필터
  await page.goto('https://www.youtube.com/results?search_query=' + encodeURIComponent(query) + '&sp=EgIIAg%253D%253D');
  await page.waitForSelector('ytd-video-renderer', { timeout: 20000 });
  await page.mouse.wheel(0, 3000);
  await page.waitForTimeout(2000);

  const videos = await page.$$eval('ytd-video-renderer', (els) =>
    els.map((el) => {
      const a = el.querySelector('a#video-title');
      const meta = [...el.querySelectorAll('#metadata-line span')].map((s) => s.textContent.trim());
      return {
        title: a?.getAttribute('title') || a?.textContent.trim(),
        url: a ? new URL(a.getAttribute('href'), 'https://www.youtube.com').href : null,
        channel: el.querySelector('ytd-channel-name a')?.textContent.trim(),
        duration: el.querySelector('badge-shape .yt-badge-shape__text, #time-status #text')?.textContent.trim(),
        meta,
      };
    }).filter((v) => v.url && v.url.includes('/watch'))
  );

  fs.writeFileSync(outFile, JSON.stringify(videos, null, 2));
  console.log(JSON.stringify(videos, null, 2));
  await browser.close();
})();
