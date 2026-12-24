"""cards.html 의 카드 5장을 1080x1350 PNG 로 저장한다. 실행: python capture.py"""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright
sys.stdout.reconfigure(encoding="utf-8")
here = Path(__file__).resolve().parent
(here / "cards").mkdir(exist_ok=True)
with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1080, "height": 1350}, device_scale_factor=1)
    page.goto((here / "cards.html").as_uri(), wait_until="networkidle")
    page.evaluate("document.fonts.ready")
    for i in range(1, 6):
        page.locator(f"#c{i}").screenshot(path=here / "cards" / f"{i:02}.png")
        print(i, page.evaluate("""i=>{const c=document.querySelector('#c'+i),r=c.getBoundingClientRect(),
          a=c.querySelector('svg.art');return [...c.querySelectorAll('h1,p,.save')].map(e=>{const g=document.createRange();
          g.selectNodeContents(e);const q=g.getBoundingClientRect();return [e.innerText.slice(0,8),'오른쪽 여백',Math.round(r.right-q.right),'아래',Math.round(q.bottom-r.top)].join(' ')})}""", i))
    b.close()
