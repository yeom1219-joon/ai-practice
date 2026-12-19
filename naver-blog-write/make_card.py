"""card.html을 1200x800 PNG(new_year_card.png)로 찍는다."""
from pathlib import Path

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1200, "height": 800})
    page.goto((HERE / "card.html").as_uri())
    page.locator("#card").screenshot(path=str(HERE / "new_year_card.png"))
    b.close()
print("saved", HERE / "new_year_card.png")
