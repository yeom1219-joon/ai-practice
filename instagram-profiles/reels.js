// 로그인된 인스타그램 프로필로 탐색(인기) 탭의 릴스를 모아 좋아요가 가장 많은 릴스를 고름
// 사용법: node reels.js 1 <쿠키 저장 경로>
// 결과: week4/insta-reels/candidates.json (후보 목록), 쿠키는 yt-dlp용 Netscape 형식으로 저장
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const n = process.argv[2] || '1';
const cookieFile = process.argv[3];
const MAX_CANDIDATES = 10;
const profileDir = path.join(__dirname, 'profiles', `계정${n}`);
const outDir = path.join(__dirname, '..', 'week4', 'insta-reels');
fs.mkdirSync(outDir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.floor(Math.random() * (b - a));

// "1.2만", "3,456", "12K", "1.5M" 같은 숫자를 정수로
function toNumber(s) {
  if (!s) return 0;
  const m = s.replace(/,/g, '').match(/([\d.]+)\s*(만|천|억|K|M|B)?/i);
  if (!m) return 0;
  const mul = { 만: 1e4, 천: 1e3, 억: 1e8, k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()] || 1;
  return Math.round(parseFloat(m[1]) * mul);
}

async function collectReels(page) {
  // 탐색 탭 링크는 /p/… 나 /아이디/reel/… 모양. 영상 여부는 상세 페이지에서 확인
  return page.$$eval('a[href*="/p/"], a[href*="/reel/"]', (as) =>
    as.map((a) => {
      const href = new URL(a.getAttribute('href'), location.origin).href.split('?')[0];
      const id = (href.match(/\/(?:p|reel)\/([^/]+)/) || [])[1];
      const looksReel = /\/reel\//.test(href) || !!a.querySelector('svg[aria-label*="릴스"], svg[aria-label*="Reel"], svg[aria-label*="Clip"], svg[aria-label*="동영상"]');
      return id ? { url: `https://www.instagram.com/reel/${id}/`, looksReel } : null;
    }).filter(Boolean)
  );
}

(async () => {
  const context = await chromium.launchPersistentContext(profileDir, {
    headless: false,
    viewport: { width: 1280, height: 900 },
  });
  const page = context.pages()[0] || (await context.newPage());

  // 1. 탐색 탭(인기 게시물)에서 릴스 링크 모으기
  await page.goto('https://www.instagram.com/explore/', { waitUntil: 'domcontentloaded' });
  await sleep(5000);
  if (await page.$('input[name="username"], input[type="password"]')) {
    console.log(`계정${n}: 로그인이 안 되어 있어요. open.js로 먼저 로그인하세요.`);
    await context.close();
    process.exit(2);
  }
  await page.screenshot({ path: path.join(outDir, 'explore-page.png') });
  const links = new Map();
  for (let i = 0; i < 6; i++) {
    for (const l of await collectReels(page)) if (!links.has(l.url) || l.looksReel) links.set(l.url, l);
    if ([...links.values()].filter((l) => l.looksReel).length >= MAX_CANDIDATES) break;
    await page.mouse.wheel(0, 1500);
    await sleep(rand(2000, 3500));
  }
  const all = [...links.values()];
  console.log(`게시물 링크 ${all.length}개 (릴스 아이콘 ${all.filter((l) => l.looksReel).length}개)`);
  // 릴스 아이콘이 붙은 것 먼저, 모자라면 나머지 게시물도 확인
  const reels = [...all.filter((l) => l.looksReel), ...all.filter((l) => !l.looksReel)].map((l) => l.url).slice(0, MAX_CANDIDATES);
  console.log(`릴스 후보 ${reels.length}개, 좋아요 수 확인 중...`);

  // 2. 각 릴스의 좋아요·댓글 수와 설명 가져오기
  const candidates = [];
  for (const url of reels) {
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await sleep(rand(2500, 4000));
      const meta = await page.evaluate(() => {
        const m = (k) => document.querySelector(`meta[property="${k}"]`)?.content || '';
        const t = document.querySelector('time[datetime]');
        return { ogTitle: m('og:title'), ogDesc: m('og:description'), ogType: m('og:type'), date: t ? t.getAttribute('datetime') : '', hasVideo: !!document.querySelector('video') || !!m('og:video') };
      });
      if (!meta.hasVideo && !/video/.test(meta.ogType)) {
        console.log(`  영상 아님, 건너뜀 ${url}`);
        continue;
      }
      // og:description 예: "좋아요 12.3만개, 댓글 456개 - id님, 날짜: "글"" / "12K likes, 456 comments - id on ..."
      const first = (meta.ogDesc.split(' - ')[0] || '').trim();
      const likes = toNumber((first.match(/좋아요\s*([\d.,]+\s*[만천억]?)/) || first.match(/([\d.,]+\s*[KMB]?)\s*likes/i) || [])[1]);
      const comments = toNumber((first.match(/댓글\s*([\d.,]+\s*[만천억]?)/) || first.match(/([\d.,]+\s*[KMB]?)\s*comments/i) || [])[1]);
      const author = (meta.ogTitle.match(/^(.*?) on Instagram/) || meta.ogDesc.match(/ - ([\w.]+)(?:님| on )/) || [])[1] || '';
      const caption = (meta.ogTitle.match(/Instagram: "([\s\S]*)"$/) || meta.ogDesc.match(/: "([\s\S]*)"/) || [])[1] || '';
      candidates.push({ url, author, likes, comments, stats: first, date: meta.date, caption: caption.trim().slice(0, 300) });
      console.log(`  좋아요 ${likes.toLocaleString()} · ${author} · ${url}`);
    } catch (e) {
      console.log(`  실패 ${url}: ${e.message}`);
    }
  }
  candidates.sort((a, b) => b.likes - a.likes);
  fs.writeFileSync(path.join(outDir, 'candidates.json'), JSON.stringify({ account: `계정${n}`, collectedAt: new Date().toISOString(), candidates }, null, 2));

  // 3. yt-dlp가 쓸 수 있게 인스타그램 쿠키를 Netscape 형식으로 내보내기 (프로젝트 밖 임시 파일)
  if (cookieFile) {
    const cookies = await context.cookies('https://www.instagram.com');
    const lines = ['# Netscape HTTP Cookie File'].concat(
      cookies.map((c) => [c.domain, c.domain.startsWith('.') ? 'TRUE' : 'FALSE', c.path, c.secure ? 'TRUE' : 'FALSE', Math.max(0, Math.round(c.expires)), c.name, c.value].join('\t'))
    );
    fs.writeFileSync(cookieFile, lines.join('\n') + '\n');
  }

  console.log('BEST ' + JSON.stringify(candidates[0] || null));
  await context.close();
})();
