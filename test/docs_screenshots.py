"""Regenerate the README screenshots in docs/screenshots/ from the mock harness.

Uses only the synthetic fixture and test/map-placeholder.svg (never a real map).
Run from the repo root (needs `pip install playwright pillow`; uses the installed Google Chrome):
    python3 test/docs_screenshots.py
PNGs are quantized to 256 colours when Pillow is available to keep them small.
"""
import os

from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))

ROOT = os.path.abspath(os.path.join(HERE, ".."))
OUT = os.path.join(ROOT, "docs", "screenshots")
os.makedirs(OUT, exist_ok=True)
BASE = "http://card.test/test/index.html"


def vac_to_map(x, y):  # same synthetic calibration as fixture.json
    return 540 + x / 12.5, 230 - y / 12.5


def open_page(browser, w, h, query=""):
    import mimetypes
    phone = w < 600
    ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=2 if phone else 1,
                              has_touch=phone, is_mobile=phone, timezone_id="UTC", locale="en-US")

    def serve(route):
        path = os.path.join(ROOT, route.request.url.split("http://card.test/", 1)[1].split("?")[0])
        if not os.path.isfile(path):
            return route.fulfill(status=404, body="not found")
        ctype = "text/javascript" if path.endswith(".js") else (mimetypes.guess_type(path)[0] or "application/octet-stream")
        with open(path, "rb") as f:
            route.fulfill(status=200, body=f.read(), headers={"content-type": ctype, "cache-control": "no-store"})

    ctx.route("http://card.test/**", serve)
    page = ctx.new_page()
    page.goto(f"{BASE}?{query}")
    page.wait_for_function("window.__ready === true")
    page.wait_for_timeout(300)
    return ctx, page


def click(page, selector):
    page.locator(f"open-dreame-vacuum-card >> {selector}").first.click()
    page.wait_for_timeout(150)


def tap_map(page, vx, vy):
    box = page.locator("open-dreame-vacuum-card >> #ov").bounding_box()
    mx, my = vac_to_map(vx, vy)
    page.mouse.click(box["x"] + mx * box["width"] / 820, box["y"] + my * box["height"] / 680)
    page.wait_for_timeout(100)


def quantize(path):
    try:
        from PIL import Image
        im = Image.open(path).convert("RGB")
        im.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(path, optimize=True)
    except ImportError:
        pass
    print(f"{os.path.basename(path)}: {os.path.getsize(path) // 1024} KB")


def shot(page, name, full=True):
    path = os.path.join(OUT, name)
    page.screenshot(path=path, full_page=full)
    quantize(path)


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True)

    for theme in ["light", "dark"]:
        ctx, page = open_page(browser, 412, 915, f"theme={theme}")
        tap_map(page, -4650, 1475)
        tap_map(page, -3450, -4250)
        shot(page, f"phone-{theme}-clean.png", full=False)
        click(page, "button.primary")
        shot(page, f"phone-{theme}-where.png", full=False)
        click(page, '[data-w="cancel"]')
        for tab, name in [("station", "base"), ("care", "care"), ("settings", "settings"), ("history", "history"), ("rooms", "rooms")]:
            click(page, f'button[data-tab="{tab}"]')
            page.evaluate("window.scrollTo(0, 0)")
            shot(page, f"phone-{theme}-{name}.png", full=False)
        ctx.close()

    ctx, page = open_page(browser, 412, 915, "variant=manual")
    shot(page, "phone-light-manual.png", full=False)
    ctx.close()

    # a narrow dashboard column (sections view on desktop): short Start label, compact tabs
    for theme in ["light", "dark"]:
        ctx, page = open_page(browser, 1280, 900, f"theme={theme}&w=330")
        if theme == "light":
            tap_map(page, -4650, 1475)
            tap_map(page, -3450, -4250)
        name = "narrow-light-rooms-selected.png" if theme == "light" else "narrow-dark-clean.png"
        path = os.path.join(OUT, name)
        page.locator("open-dreame-vacuum-card").screenshot(path=path)
        quantize(path)
        ctx.close()

    for theme in ["light", "dark"]:
        ctx, page = open_page(browser, 1280, 800, f"theme={theme}")
        tap_map(page, -4650, 1475)
        shot(page, f"desktop-{theme}-clean.png", full=False)
        for tab, name in [("station", "base"), ("history", "history")]:
            click(page, f'button[data-tab="{tab}"]')
            shot(page, f"desktop-{theme}-{name}.png", full=False)
        ctx.close()

    browser.close()
