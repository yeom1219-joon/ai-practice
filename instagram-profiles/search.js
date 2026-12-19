// 로그인된 인스타그램 프로필로 키워드를 검색해 게시물 이미지·글을 저장
// 사용법: node search.js 1   (계정1 프로필)   /   node search.js 2
// 결과: week4/insta-sinsa-matjip/계정N/ 안에 images/, results.json, README.md
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const n = process.argv[2] || '1';
const KEYWORD = '신사맛집';
const MAX_POSTS = 12;
const profileDir = path.join(__dirname, 'profiles', `계정${n}`);
const outDir = path.join(__dirname, '..', 'week4', 'insta-sinsa-matjip', `계정${n}`);
const imgDir = path.join(outDir, 'images');
fs.mkdirSync(imgDir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.floor(Math.random() * (b - a));

async function collectPosts(page) {
  return page.$$eval('a[href*="/p/"], a[href*="/reel/"]', (as) =>
    as.map((a) => {
      const img = a.querySelector('img');
      return {
        url: new URL(a.getAttribute('href'), location.origin).href.split('?')[0],
        thumb: img ? img.currentSrc || img.src : null,
        alt: img ? img.alt : '',
      };
    })
  );
}

async function gatherFrom(page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await sleep(5000);
  const seen = new Map();
  for (let i = 0; i < 4 && seen.size < MAX_POSTS; i++) {
    for (const p of await collectPosts(page)) if (!seen.has(p.url)) seen.set(p.url, p);
    await page.mouse.wheel(0, 1500);
    await sleep(rand(2000, 3500));
  }
  return [...seen.values()];
}

(async () => {
  const context = await chromium.launchPersistentContext(profileDir, {
    headless: false,
    viewport: { width: 1280, height: 900 },
  });
  const page = context.pages()[0] || (await context.newPage());

  const q = encodeURIComponent(KEYWORD);
  const sources = [
    `https://www.instagram.com/explore/search/keyword/?q=${q}`,
    `https://www.instagram.com/explore/tags/${q}/`,
  ];

  let posts = [];
  let usedUrl = '';
  for (const src of sources) {
    posts = await gatherFrom(page, src);
    usedUrl = src;
    if (posts.length) break;
  }

  // 로그인 여부 확인 (로그인 폼이 보이면 로그인 안 된 상태)
  const loginForm = await page.$('input[name="username"], input[type="password"]');
  await page.screenshot({ path: path.join(outDir, 'search-page.png') });
  if (loginForm && !posts.length) {
    console.log(`계정${n}: 로그인이 안 되어 있어요. open.js로 먼저 로그인하세요.`);
    await context.close();
    process.exit(2);
  }

  posts = posts.slice(0, MAX_POSTS);
  console.log(`계정${n}: 게시물 ${posts.length}개 수집, 상세 정보 가져오는 중...`);

  const results = [];
  for (let i = 0; i < posts.length; i++) {
    const p = posts[i];
    const num = String(i + 1).padStart(2, '0');
    let meta = {};
    try {
      await page.goto(p.url, { waitUntil: 'domcontentloaded' });
      await sleep(rand(2500, 4000));
      meta = await page.evaluate(() => {
        const m = (k) => document.querySelector(`meta[property="${k}"]`)?.content || '';
        const t = document.querySelector('time[datetime]');
        return {
          ogImage: m('og:image'),
          ogTitle: m('og:title'),
          ogDesc: m('og:description'),
          date: t ? t.getAttribute('datetime') : '',
        };
      });
    } catch (e) {
      console.log(`  ${num} 상세 페이지 실패: ${e.message}`);
    }

    // 이미지 저장 (원본 og:image 우선, 없으면 검색 화면 썸네일)
    let imageFile = '';
    for (const src of [meta.ogImage, p.thumb].filter(Boolean)) {
      try {
        const res = await context.request.get(src);
        if (res.ok()) {
          imageFile = `images/${num}.jpg`;
          fs.writeFileSync(path.join(outDir, imageFile), await res.body());
          break;
        }
      } catch {}
    }
    // 이미지 다운로드가 모두 실패하면 게시물 화면을 캡처
    if (!imageFile) {
      imageFile = `images/${num}-screenshot.png`;
      await page.screenshot({ path: path.join(outDir, imageFile) });
    }

    // og:title 예: "작성자 on Instagram: "글..."" / og:description 예: "좋아요 120개, 댓글 5개 - id님, 날짜: "글""
    const author = (meta.ogTitle.match(/^(.*?) on Instagram/) || meta.ogDesc.match(/(?:^|- )([\w.]+) on [A-Z]/) || [])[1] || '';
    const caption = (meta.ogTitle.match(/Instagram: "([\s\S]*)"$/) || meta.ogDesc.match(/: "([\s\S]*)"/) || [])[1] || p.alt || '';
    const first = (meta.ogDesc.split(' - ')[0] || '').trim();
    const stats = /likes|좋아요/.test(first) ? first : '';

    results.push({ no: i + 1, url: p.url, author, date: meta.date, stats, caption: caption.trim(), image: imageFile });
    console.log(`  ${num} 저장 완료 ${author}`);
  }

  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify({ account: `계정${n}`, keyword: KEYWORD, source: usedUrl, collectedAt: new Date().toISOString(), results }, null, 2));

  const md = [
    `# 인스타그램 '${KEYWORD}' 검색 결과 — 계정${n}`,
    '',
    `- 수집 시각: ${new Date().toLocaleString('ko-KR')}`,
    `- 검색 주소: ${usedUrl}`,
    `- 게시물 수: ${results.length}개`,
    '',
    '![검색 화면](search-page.png)',
    '',
    ...results.flatMap((r) => [
      `## ${r.no}. ${r.author || '(작성자 미확인)'}`,
      '',
      `![${r.no}번 게시물](${r.image})`,
      '',
      r.stats ? `- ${r.stats}` : '',
      r.date ? `- 작성일: ${r.date.slice(0, 10)}` : '',
      `- 링크: ${r.url}`,
      '',
      r.caption ? '> ' + r.caption.replace(/\n+/g, '\n> ').slice(0, 600) : '',
      '',
    ]),
  ].join('\n');
  fs.writeFileSync(path.join(outDir, 'README.md'), md);

  console.log(`계정${n}: 완료 → ${outDir}`);
  await context.close();
})();
