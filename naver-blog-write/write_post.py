"""열려 있는 글쓰기 화면(open_write.py --debug)에 붙어서 제목·이미지·본문을 채운다.

  py -3.13 naver-blog-write/write_post.py            → 내용만 채우고 멈춤
  py -3.13 naver-blog-write/write_post.py --publish  → 발행까지
"""
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
IMAGE = HERE / "new_year_card.png"

TITLE = "2026년을 보내며, 고마운 마음을 전해요"
BODY = [
    "안녕하세요! 어느덧 2026년도 마지막 주를 앞두고 있네요.",
    "",
    "올 한 해 제 블로그를 찾아 주시고 글을 읽어 주신 모든 분께 진심으로 감사드립니다.",
    "새로운 것을 배우고 직접 만들어 보면서 한 걸음씩 성장할 수 있었던 한 해였어요.",
    "",
    "다가오는 2027년에도 꾸준히 기록하고 나누는 블로그가 되도록 노력할게요.",
    "따뜻한 연말 보내시고, 새해 복 많이 받으세요!",
]


def get_editor(b):
    page = [pg for pg in b.contexts[0].pages if "blog.naver.com" in pg.url][-1]
    return page, page.frame(name="mainFrame")


def fill(page, f):
    # 제목
    f.locator(".se-documentTitle .se-text-paragraph").first.click()
    page.keyboard.type(TITLE)

    # 본문 첫 줄에 커서를 두고 이미지 올리기
    f.locator(".se-component.se-text .se-text-paragraph").first.click()
    with page.expect_file_chooser() as fc:
        f.locator("button.se-image-toolbar-button").click()
    fc.value.set_files(str(IMAGE))
    f.locator(".se-component.se-image img").first.wait_for(timeout=30000)
    page.wait_for_timeout(1500)

    # 이미지 아래 문단에 본문 입력
    f.locator(".se-component.se-text .se-text-paragraph").last.click()
    for i, line in enumerate(BODY):
        if line:
            page.keyboard.type(line)
        if i < len(BODY) - 1:
            page.keyboard.press("Enter")
    page.wait_for_timeout(500)


def publish(page, f):
    f.locator("button[class*=publish_btn]").first.click()
    confirm = f.locator("button[class*=confirm_btn]").first
    confirm.wait_for(timeout=10000)
    page.wait_for_timeout(800)
    confirm.click()
    page.wait_for_url(lambda u: "Redirect=Write" not in u and "PostWriteForm" not in u, timeout=30000)
    page.wait_for_load_state("domcontentloaded")
    print("발행 완료:", page.url)


def main():
    with sync_playwright() as p:
        b = p.chromium.connect_over_cdp("http://127.0.0.1:9222")
        page, f = get_editor(b)
        if "--publish" in sys.argv:
            publish(page, f)
        else:
            fill(page, f)
            print("내용 입력 완료")
        page.screenshot(path=str(HERE / "last_screen.png"))


if __name__ == "__main__":
    main()
