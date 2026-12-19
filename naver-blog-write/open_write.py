"""네이버 블로그를 열고 글쓰기 화면까지 들어가는 Playwright 스크립트.

- 전용 브라우저 프로필(.profile 폴더)을 써서, 한 번 로그인하면 다음부터는 로그인이 유지된다.
- 로그인 화면이 나오면 직접 로그인하면 되고, 로그인이 끝나면 글쓰기 화면으로 넘어간다.
- 브라우저 창을 닫으면 스크립트도 끝난다.

실행:  py -3.13 naver-blog-write/open_write.py
       py -3.13 naver-blog-write/open_write.py --debug   (다른 스크립트가 9222 포트로 붙어서 조작 가능)
"""
import sys
from pathlib import Path

from playwright.sync_api import TimeoutError as PWTimeout
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
PROFILE = HERE / ".profile"
HOME = "https://section.blog.naver.com/"
WRITE = "https://blog.naver.com/GoBlogWrite.naver"


def is_login(url: str) -> bool:
    return "nid.naver.com" in url


def main() -> None:
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(
            str(PROFILE),
            headless=False,
            no_viewport=True,
            args=["--start-maximized"]
            + (["--remote-debugging-port=9222"] if "--debug" in sys.argv else []),
        )
        page = ctx.pages[0] if ctx.pages else ctx.new_page()

        page.goto(HOME)
        print("1) 네이버 블로그 홈을 열었어요.")

        # 홈의 '글쓰기' 버튼을 눌러 보고, 안 되면 글쓰기 주소로 바로 이동
        try:
            with ctx.expect_page(timeout=5000) as new_page:
                page.get_by_role("link", name="글쓰기").first.click(timeout=5000)
            page = new_page.value
            print("2) '글쓰기' 버튼을 눌렀어요.")
        except PWTimeout:
            if not is_login(page.url) and "Write" not in page.url:
                page.goto(WRITE)
            print("2) 글쓰기 주소로 이동했어요.")

        page.wait_for_load_state("domcontentloaded")

        if is_login(page.url):
            print("3) 로그인 화면이에요. 브라우저에서 직접 로그인해 주세요. (기다리는 중)")
            page.wait_for_url(lambda u: not is_login(u), timeout=0)
            page.wait_for_load_state("domcontentloaded")

        print(f"4) 글쓰기 화면에 들어왔어요: {page.url}")
        print("   브라우저 창을 닫으면 스크립트가 끝나요.")

        ctx.wait_for_event("close", timeout=0)


if __name__ == "__main__":
    main()
