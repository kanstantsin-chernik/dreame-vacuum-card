"""Browser test for the card using the mock hass in test/index.html.

Run from the repo root (needs `pip install playwright`; uses the installed Google Chrome):
    python3 test/e2e.py
Files are served from the repo by Playwright request interception (no web server needed).
Screenshots go to test/screenshots/.
"""
import mimetypes
import os
import sys

from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
BASE = "http://card.test/test/index.html"
OUT = os.path.join(os.path.dirname(__file__), "screenshots")
os.makedirs(OUT, exist_ok=True)
P = "x60_max_ultra_complete"
failures = []


def check(cond, msg):
    print(("PASS " if cond else "FAIL ") + msg)
    if not cond:
        failures.append(msg)


def vac_to_map(x, y):  # same synthetic calibration as fixture.json
    return 540 + x / 12.5, 230 - y / 12.5


def open_page(browser, w, h, query=""):
    ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=2 if w < 600 else 1,
                              has_touch=w < 600, is_mobile=w < 600, timezone_id="UTC", locale="en-US")
    def serve(route):
        path = os.path.join(ROOT, route.request.url.split("http://card.test/", 1)[1].split("?")[0])
        if not os.path.isfile(path):
            return route.fulfill(status=404, body="not found")
        ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
        if path.endswith(".js"):
            ctype = "text/javascript"
        with open(path, "rb") as f:
            route.fulfill(status=200, body=f.read(), headers={"content-type": ctype, "cache-control": "no-store"})
    ctx.route("http://card.test/**", serve)
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(f"{BASE}?{query}")
    page.wait_for_function("window.__ready === true")
    page.wait_for_timeout(300)
    return ctx, page, errors


def calls(page):
    return page.evaluate("window.__calls")


def click_card(page, selector):
    page.locator(f"open-dreame-vacuum-card >> {selector}").first.click()


def map_point(page, vx, vy):
    box = page.locator("open-dreame-vacuum-card >> #ov").bounding_box()
    mx, my = vac_to_map(vx, vy)
    return box["x"] + mx * box["width"] / 820, box["y"] + my * box["height"] / 680


def tap_map(page, vx, vy):
    x, y = map_point(page, vx, vy)
    page.mouse.click(x, y)
    page.wait_for_timeout(100)


def shot(page, name, full=True):
    page.screenshot(path=os.path.join(OUT, name), full_page=full)


HINTS = ["Tap rooms to preselect", "Start cleaning lets you choose", "Drag on the map to draw a zone",
         "Tap the map to choose"]


def check_no_hint(page, label):
    txt = page.evaluate("""() => { const r = document.querySelector('open-dreame-vacuum-card').shadowRoot;
      return { hint: !!r.querySelector('#hint, .hint'), text: r.getElementById('tab').innerText }; }""")
    left = [h for h in HINTS if h in txt["text"]]
    check(not txt["hint"] and not left, f"no map instruction hint ({label}) {left}")


# ---- compact header (v1.1.4): area/time chips live in the right column under the battery
V113_HDR = {320: 115, 360: 115, 412: 115, 600: 115}  # v1.1.3 header heights with this fixture (chips in their own row)
V113_CHIP_ROW = 34                                    # that row's height (10 px margin + 24 px chip)
HDR = """() => { const r = document.querySelector('open-dreame-vacuum-card').shadowRoot;
  const b = (e) => { const x = e.getBoundingClientRect(); return { l: x.left, t: x.top, r: x.right, b: x.bottom, w: x.width, h: x.height }; };
  const q = (s) => r.querySelector(s), hdr = q('#header');
  const chips = [...r.querySelectorAll('.stat')];
  return { card: b(r.host), hdr: b(hdr), row: b(q('.hdr-row')), robot: b(q('.robot')), text: b(q('.hdr-text')),
    name: b(q('.name')), state: b(q('.state')), sub: q('.sub') ? b(q('.sub')) : null, bat: b(q('.bat')), side: b(q('.hdr-side')),
    stateLines: Math.round(q('.state').getBoundingClientRect().height / parseFloat(getComputedStyle(q('.state')).lineHeight)),
    chips: chips.map(c => ({ ...b(c), txt: c.textContent.trim(), inSide: !!c.closest('.hdr-side'), clip: c.scrollWidth > c.clientWidth + 0.5 })),
    stray: [...hdr.children].filter(e => !e.classList.contains('hdr-row')).map(e => e.className),
    clip: [q('.bat'), q('.state')].filter(e => e.scrollWidth > e.clientWidth + 0.5).map(e => e.className) }; }"""


def overlap(a, b):
    return min(a["r"], b["r"]) - max(a["l"], b["l"]) > 0.5 and min(a["b"], b["b"]) - max(a["t"], b["t"]) > 0.5


def check_header(page, tag, w, base=True):
    m = page.evaluate(HDR)
    ch = m["chips"]
    check(m["hdr"]["w"] == w, f"{tag}: header is {w} px wide ({m['hdr']['w']})")
    check(not m["stray"] and ch and all(c["inSide"] for c in ch), f"{tag}: no separate chip row, chips in the right column {m['stray']}")
    check(all(c["l"] >= m["text"]["r"] for c in ch), f"{tag}: chips sit right of the status text block")
    check(all(c["t"] >= m["row"]["t"] - 0.5 and c["b"] <= m["row"]["b"] + 0.5 for c in ch), f"{tag}: chips within the header row's height")
    check(m["bat"]["b"] <= min(c["t"] for c in ch) + 0.5 and abs(m["bat"]["t"] - m["name"]["t"]) <= 4,
          f"{tag}: battery on the name line, chips under it (bat top {m['bat']['t']:.0f}, name top {m['name']['t']:.0f})")
    stacked = all(b["t"] >= a["b"] - 0.5 for a, b in zip(ch, ch[1:]))
    side = all(abs(b["t"] - a["t"]) < 1 for a, b in zip(ch, ch[1:]))
    check(stacked if w < 560 else side, f"{tag}: chips {'stack' if w < 560 else 'sit side by side'} ({[round(c['t']) for c in ch]})")
    boxes = [("robot", m["robot"]), ("text", m["text"]), ("bat", m["bat"])] + [(c["txt"], c) for c in ch]
    for k in ("name", "state", "sub"):
        if m[k]:
            boxes.append((k, m[k]))
    inner = {"name", "state", "sub"}  # children of "text": compared with everything but "text"
    clash = [(a[0], b[0]) for i, a in enumerate(boxes) for b in boxes[i + 1:]
             if not ("text" in (a[0], b[0]) and {a[0], b[0]} & inner) and overlap(a[1], b[1])]
    check(not clash, f"{tag}: nothing in the header overlaps {clash}")
    inside = all(x["l"] >= m["hdr"]["l"] - 0.5 and x["r"] <= m["hdr"]["r"] + 0.5 and x["t"] >= m["hdr"]["t"] - 0.5 and x["b"] <= m["hdr"]["b"] + 0.5
                 for _, x in boxes)
    check(inside and not m["clip"] and not any(c["clip"] for c in ch), f"{tag}: nothing clipped {m['clip']} {[c['txt'] for c in ch if c['clip']]}")
    check(m["stateLines"] <= 2 and m["state"]["w"] >= 0.45 * m["row"]["w"], f"{tag}: status text keeps the width ({m['state']['w']:.0f}/{m['row']['w']:.0f} px, {m['stateLines']} line(s))")
    if base:
        old = V113_HDR[w]
        check(m["hdr"]["h"] <= old - V113_CHIP_ROW + 1, f"{tag}: header {m['hdr']['h']:.0f} px, v1.1.3 was {old} px (-{old - m['hdr']['h']:.0f})")
    return m


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True)

    # ---- phone, light: every tab renders
    ctx, page, errors = open_page(browser, 412, 915)
    shot(page, "phone-light-clean.png")
    for tab in ["rooms", "station", "care", "settings", "history"]:
        click_card(page, f'button[data-tab="{tab}"]')
        page.wait_for_timeout(150)
        html = page.locator("open-dreame-vacuum-card >> #tab").inner_html()
        check(len(html) > 200, f"tab {tab} renders content")
        shot(page, f"phone-light-{tab}.png")
    # consumable bars
    bars = page.evaluate("""() => { const c = document.querySelector('open-dreame-vacuum-card');
      c.shadowRoot.querySelector('button[data-tab=care]').click();
      return [...c.shadowRoot.querySelectorAll('.cons .bar i')].map(i => i.style.width); }""")
    check(len(bars) >= 5 and "91%" in bars and "17%" in bars, f"consumable bars present {bars}")
    low = page.locator("open-dreame-vacuum-card >> .cons.warn").count()
    check(low >= 2, "low consumables (17%) are coloured as warning")
    # reset with confirm
    click_card(page, f'button[data-entity="button.{P}_reset_main_brush"]')
    page.wait_for_timeout(100)
    check(page.locator("open-dreame-vacuum-card >> #dlg").is_visible(), "reset asks for confirmation")
    click_card(page, '#dlg-btns button[data-v="1"]')
    page.wait_for_timeout(100)
    c = calls(page)
    check(c and c[-1] == {"domain": "button", "service": "press", "data": {"entity_id": f"button.{P}_reset_main_brush"}},
          f"reset main brush payload {c[-1:]}")
    check(not errors, f"no console errors (phone light) {errors}")
    ctx.close()

    # ---- rooms: map taps preselect, Start opens the "Where" dialog -> vacuum_clean_segment
    ctx, page, errors = open_page(browser, 412, 915)
    sel = lambda: page.evaluate("() => [...document.querySelector('open-dreame-vacuum-card')._rooms]")
    tap_map(page, -4650, 1475)   # Kitchen (3)
    tap_map(page, -3450, -4250)  # Bathroom (2)
    check(sel() == [3, 2], f"map taps preselect rooms in order {sel()}")
    check_no_hint(page, "rooms mode, 2 selected")
    start = page.locator("open-dreame-vacuum-card >> button.primary").first.inner_text()
    check("2 rooms" in start, f"selected-room counter still shown on Start {start!r}")
    tap_map(page, -4650, 1475)
    check(sel() == [2], "second tap deselects room")
    tap_map(page, -4650, 1475)
    shot(page, "phone-light-rooms-selected.png")
    click_card(page, "button.primary")
    page.wait_for_timeout(150)
    check(page.locator("open-dreame-vacuum-card >> #dlg").is_visible(), "Start opens the where dialog")
    pre = page.evaluate("""() => [...document.querySelector('open-dreame-vacuum-card').shadowRoot.querySelectorAll('.wroom.on')].map(b => b.dataset.id + ':' + b.querySelector('.ord').textContent)""")
    check(pre == ["2:1", "3:2"] or sorted(pre) == ["2:1", "3:2"], f"dialog preselects map rooms with order {pre}")
    click_card(page, '.wroom[data-id="4"]')
    click_card(page, '[data-act="wrep"][data-value="2"]')
    shot(page, "phone-light-where-dialog.png", full=False)
    n0 = len(calls(page))
    click_card(page, '[data-w="start"]')
    page.wait_for_timeout(100)
    c = calls(page)[-1]
    check(len(calls(page)) == n0 + 1 and c["service"] == "vacuum_clean_segment" and c["data"]["segments"] == [2, 3, 4]
          and c["data"]["repeats"] == 2, f"dialog clean_segment payload {c}")
    # whole home
    click_card(page, "button.primary")
    click_card(page, '[data-w="all"]')
    click_card(page, '[data-w="start"]')
    page.wait_for_timeout(100)
    c = calls(page)[-1]
    check(c == {"domain": "vacuum", "service": "start", "data": {"entity_id": f"vacuum.{P}"}}, f"whole home payload {c}")
    # cancel sends nothing
    n0 = len(calls(page))
    click_card(page, "button.primary")
    click_card(page, '[data-w="cancel"]')
    page.wait_for_timeout(100)
    check(len(calls(page)) == n0 and not page.locator("open-dreame-vacuum-card >> #dlg").is_visible(), "cancel closes without a call")

    # ---- Genius / Manual and the cleaning row (mock simulates the robot's state changes)
    on = lambda: page.evaluate("""() => [...document.querySelector('open-dreame-vacuum-card').shadowRoot.querySelectorAll('.mbtn.on')].map(b => b.dataset.mode || b.dataset.choice)""")
    check(on() == ["genius", "vm"], f"rows reflect state (genius, vacuum&mop) {on()}")
    absent = page.evaluate(f"""() => {{ const r = document.querySelector('open-dreame-vacuum-card').shadowRoot.getElementById('controls');
        return !r.querySelector('[data-entity="select.{P}_carpet_cleaning"]') && !r.querySelector('[data-entity="select.{P}_cleangenius"]'); }}""")
    check(absent, "carpet cleaning and CleanGenius selects are not on the Clean tab")
    nobase = page.evaluate(f"""() => !document.querySelector('open-dreame-vacuum-card').shadowRoot.getElementById('controls').querySelector('[data-entity="button.{P}_self_clean"]')""")
    check(nobase, "base station buttons are not on the Clean tab")
    h = page.evaluate("() => [...document.querySelector('open-dreame-vacuum-card').shadowRoot.querySelectorAll('.mbtn')].map(b => b.getBoundingClientRect().height)")
    check(h and all(32 <= x <= 36 for x in h), f"mode pills are compact (32-36 px) {h}")
    def step(selector, label, expect):
        n0 = len(calls(page))
        click_card(page, selector)
        page.wait_for_timeout(1200)
        got = [(c["domain"], c["service"], c["data"]) for c in calls(page)[n0:]]
        check(got == expect, f"{label}: {got}")
    E = lambda k: f"select.{P}_{k}"
    step('[data-act="cmode"][data-mode="manual"]', "Manual", [
        ("select", "select_option", {"entity_id": E("cleangenius"), "option": "off"}),
        ("select", "select_option", {"entity_id": E("suction_level"), "option": "strong"}),
        ("number", "set_value", {"entity_id": f"number.{P}_wetness_level", "value": 20}),
    ])
    check(on() == ["manual", "vm"], f"rows after Manual {on()}")
    info = page.locator("open-dreame-vacuum-card >> .cinfo").first.inner_text()
    check("Strong suction" in info and "water 20" in info, f"manual status line still shown {info!r}")
    shot(page, "phone-light-manual.png")
    step('[data-act="cchoice"][data-choice="mav"]', "Manual + Mop after Vacuum",
         [("select", "select_option", {"entity_id": E("cleaning_mode"), "option": "mopping_after_sweeping"})])
    step('[data-act="cmode"][data-mode="genius"]', "Genius (re-applies Mop after Vacuum)", [
        ("select", "select_option", {"entity_id": E("cleangenius"), "option": "deep_cleaning"}),
        ("select", "select_option", {"entity_id": E("cleangenius_mode"), "option": "mop_after_vacuum"}),
    ])
    check(on() == ["genius", "mav"], f"rows after Genius {on()}")
    step('[data-act="cchoice"][data-choice="vm"]', "Genius + Vacuum & Mop",
         [("select", "select_option", {"entity_id": E("cleangenius_mode"), "option": "vacuum_and_mop"})])
    step('[data-act="cmode"][data-mode="manual"]', "Manual again (re-applies Vacuum & Mop)", [
        ("select", "select_option", {"entity_id": E("cleangenius"), "option": "off"}),
        ("select", "select_option", {"entity_id": E("cleaning_mode"), "option": "sweeping_and_mopping"}),
    ])
    check(not errors, f"no console errors (rooms dialog + modes) {errors}")
    ctx.close()

    ctx, page, errors = open_page(browser, 412, 915)
    tol = 2 * 12.5 * 2  # two CSS px of rounding at this scale
    # ---- zone drag -> vacuum_clean_zone
    click_card(page, 'button[data-mode="zone"]')
    check_no_hint(page, "zone mode")
    page.wait_for_timeout(150)
    x0, y0 = map_point(page, -2000, 2000)
    x1, y1 = map_point(page, 0, 0)
    page.mouse.move(x0, y0)
    page.mouse.down()
    page.mouse.move((x0 + x1) / 2, (y0 + y1) / 2, steps=4)
    page.mouse.move(x1, y1, steps=4)
    page.mouse.up()
    page.wait_for_timeout(150)
    shot(page, "phone-light-zone.png")
    click_card(page, "button.primary")
    page.wait_for_timeout(100)
    c = calls(page)[-1]
    z = c["data"].get("zone", [[0]])[0]
    ok = c["service"] == "vacuum_clean_zone" and all(abs(a - b) <= tol for a, b in zip(z, [-2000, 0, 0, 2000]))
    check(ok, f"clean_zone payload {c}")

    # ---- goto tap
    click_card(page, 'button[data-mode="goto"]')
    check_no_hint(page, "goto mode")
    tap_map(page, 1000, 1000)
    click_card(page, "button.primary")
    page.wait_for_timeout(100)
    c = calls(page)[-1]
    check(c["service"] == "vacuum_goto" and abs(c["data"]["x"] - 1000) <= tol and abs(c["data"]["y"] - 1000) <= tol,
          f"goto payload {c}")
    # ---- spot
    click_card(page, 'button[data-mode="spot"]')
    check_no_hint(page, "spot mode")
    tap_map(page, -1000, -3000)
    click_card(page, "button.primary")
    page.wait_for_timeout(100)
    c = calls(page)[-1]
    check(c["service"] == "vacuum_clean_spot" and len(c["data"]["points"]) == 1, f"clean_spot payload {c}")
    check(not errors, f"no console errors (map interactions) {errors}")
    ctx.close()

    # ---- manual (CleanGenius off) controls + cleaning state + state push diffing
    ctx, page, errors = open_page(browser, 412, 915, "variant=manual,cleaning")
    shot(page, "phone-light-cleaning-manual.png")
    click_card(page, 'button[data-act="tune"]')
    click_card(page, f'button[data-act="option"][data-entity="select.{P}_suction_level"][data-value="turbo"]')
    page.wait_for_timeout(100)
    c = calls(page)[-1]
    check(c == {"domain": "select", "service": "select_option", "data": {"entity_id": f"select.{P}_suction_level", "option": "turbo"}},
          f"suction segmented control payload {c}")
    check(page.locator("open-dreame-vacuum-card >> button.primary").inner_text().strip() == "Pause", "primary is Pause while cleaning")
    click_card(page, "button.primary")
    page.wait_for_timeout(100)
    check(calls(page)[-1]["service"] == "pause", "pause call")
    page.evaluate(f"window.__push('vacuum.{P}', 'paused', {{running:false, paused:true}})")
    page.wait_for_timeout(100)
    check(page.locator("open-dreame-vacuum-card >> button.primary").inner_text().strip() == "Resume", "primary becomes Resume after state push")
    # map image element survives state pushes (no full rebuild)
    same = page.evaluate("""() => { const r = document.querySelector('open-dreame-vacuum-card').shadowRoot;
        const a = r.getElementById('img'); window.__push('sensor.x60_max_ultra_complete_battery_level', '80', {unit_of_measurement:'%'});
        return a === r.getElementById('img'); }""")
    check(same, "map <img> is reused across hass updates")
    click_card(page, 'button[data-tab="settings"]')
    page.wait_for_timeout(100)
    click_card(page, f'button[data-act="toggle"][data-entity="switch.{P}_carpet_boost"]')
    page.wait_for_timeout(100)
    c = calls(page)[-1]
    check(c == {"domain": "switch", "service": "turn_off", "data": {"entity_id": f"switch.{P}_carpet_boost"}}, f"switch toggle payload {c}")
    click_card(page, 'button[data-tab="rooms"]')
    page.wait_for_timeout(100)
    page.evaluate("""() => document.querySelector('open-dreame-vacuum-card').shadowRoot.querySelectorAll('details.room').forEach((d,i)=>{ if(i<2) d.open = true; })""")
    shot(page, "phone-light-rooms-custom.png")
    check(not errors, f"no console errors (manual variant) {errors}")
    ctx.close()

    # ---- dark phone + error banner
    ctx, page, errors = open_page(browser, 412, 915, "theme=dark&variant=error")
    check(page.locator("open-dreame-vacuum-card >> .banner.error").count() == 1, "error banner shown")
    shot(page, "phone-dark-clean-error.png")
    click_card(page, 'button[data-tab="station"]')
    shot(page, "phone-dark-station.png")
    check(page.locator("open-dreame-vacuum-card >> .tile.bad").count() >= 1, "bad station status highlighted")
    check(not errors, f"no console errors (dark) {errors}")
    ctx.close()

    # ---- desktop light + dark
    for theme in ["light", "dark"]:
        ctx, page, errors = open_page(browser, 1280, 800, f"theme={theme}")
        shot(page, f"desktop-{theme}-clean.png")
        click_card(page, 'button[data-tab="care"]')
        shot(page, f"desktop-{theme}-care.png")
        check(not errors, f"no console errors (desktop {theme}) {errors}")
        ctx.close()

    # ---- every icon the card draws is vendored in test/mdi-icons.js (screenshots show real glyphs)
    ctx, page, errors = open_page(browser, 412, 915, "variant=manual")
    for tab in ["clean", "rooms", "station", "care", "settings", "history"]:
        click_card(page, f'button[data-tab="{tab}"]')
        page.wait_for_timeout(100)
        missing = page.evaluate("""() => [...document.querySelector('open-dreame-vacuum-card').shadowRoot
            .querySelectorAll('ha-icon[data-missing]')].map(i => i.getAttribute('icon'))""")
        check(not missing, f"tab {tab}: every icon is in test/mdi-icons.js {missing}")
    ctx.close()

    # ---- narrow columns (sections view on desktop, ~330 px): the Start pill stays one line,
    # all six tabs fit without clipping, and the Clean tab's pills don't overflow
    MEASURE = """() => { const r = document.querySelector('open-dreame-vacuum-card').shadowRoot;
      const p = r.querySelector('#controls .actions button.primary');
      const lbl = [...p.querySelectorAll('span')].find(s => getComputedStyle(s).display !== 'none');
      const lh = parseFloat(getComputedStyle(lbl).lineHeight);
      const nav = r.getElementById('tabs'), nr = nav.getBoundingClientRect();
      const tabs = [...nav.querySelectorAll('button.tab')].map(b => { const br = b.getBoundingClientRect();
        return { t: b.textContent.trim(), fits: b.scrollWidth <= b.clientWidth && br.left >= nr.left - 0.5 && br.right <= nr.right + 0.5 && br.width > 0 }; });
      const pills = [...r.querySelectorAll('#controls .mode, #controls .mbtn, #controls .round, #controls .primary')]
        .filter(b => b.offsetParent).map(b => ({ t: b.textContent.trim() || b.getAttribute('aria-label'),
          ok: b.scrollWidth <= b.clientWidth && b.getBoundingClientRect().height <= 52 }));
      return { card: Math.round(r.host.getBoundingClientRect().width), h: p.getBoundingClientRect().height, label: lbl.textContent,
        lines: Math.round(lbl.getBoundingClientRect().height / lh), lclip: lbl.scrollWidth > lbl.clientWidth,
        nav: [nav.scrollWidth, nav.clientWidth], tabs, badPills: pills.filter(x => !x.ok).map(x => x.t) }; }"""
    for w in [320, 360, 412, 600]:
        for theme in ["light", "dark"]:
            ctx, page, errors = open_page(browser, 1280, 900, f"theme={theme}&w={w}")
            check_header(page, f"{w}px {theme} header", w)
            for selected in [0, 2]:
                if selected:
                    tap_map(page, -4650, 1475)
                    tap_map(page, -3450, -4250)
                m = page.evaluate(MEASURE)
                tag = f"{w}px {theme}{' 2 rooms' if selected else ''}"
                check(m["card"] == w, f"{tag}: card is {w} px wide ({m['card']})")
                check(m["h"] <= 52, f"{tag}: Start button height {m['h']} <= 52")
                check(m["lines"] == 1 and not m["lclip"], f"{tag}: Start label '{m['label']}' is one unclipped line")
                want = (("Start" if w <= 380 else "Start cleaning") if not selected
                        else "Start · 2" if w <= 380 else "Start · 2 rooms" if w <= 440 else "Start cleaning · 2 rooms")
                check(m["label"] == want, f"{tag}: Start label is '{want}' ({m['label']!r})")
                check(len(m["tabs"]) == 6 and all(t["fits"] for t in m["tabs"]) and m["nav"][0] <= m["nav"][1],
                      f"{tag}: all 6 tabs visible and unclipped {m['nav']} {[t['t'] for t in m['tabs'] if not t['fits']]}")
                check(not m["badPills"], f"{tag}: Clean tab pills fit {m['badPills']}")
            page.locator("open-dreame-vacuum-card").screenshot(path=os.path.join(OUT, f"narrow-{w}-{theme}.png"))
            check(not errors, f"no console errors ({w}px {theme}) {errors}")
            ctx.close()

    # ---- header with long status text and a third chip (cleaning progress), narrow and wide
    for w in [320, 360, 412, 600]:
        for theme in ["light", "dark"]:
            ctx, page, errors = open_page(browser, 1280, 900, f"theme={theme}&variant=cleaning&w={w}")
            check_header(page, f"{w}px {theme} cleaning header", w, base=False)
            page.evaluate(f"window.__push('sensor.{P}_state', 'charging_completed'); window.__push('sensor.{P}_status', 'sleeping')")
            page.wait_for_timeout(100)
            m = check_header(page, f"{w}px {theme} 'Charging completed' header", w, base=False)
            check(len(m["chips"]) == 3, f"{w}px {theme}: area, time and progress chips {[c['txt'] for c in m['chips']]}")
            if w == 320:
                page.locator("open-dreame-vacuum-card >> #header").screenshot(path=os.path.join(OUT, f"header-320-{theme}-long.png"))
            check(not errors, f"no console errors (header {w}px {theme}) {errors}")
            ctx.close()

    # ---- header chips: same meaning, not clickable, hidden when the sensor is missing
    ctx, page, errors = open_page(browser, 412, 915)
    chips = page.evaluate("() => [...document.querySelector('open-dreame-vacuum-card').shadowRoot.querySelectorAll('.stat')].map(c => c.title + ': ' + c.textContent.trim())")
    check(chips == ["Cleaned area: 42 ft²", "Cleaning time: 25 min"], f"header chips {chips}")
    n0 = len(calls(page))
    click_card(page, ".stat")
    page.wait_for_timeout(100)
    check(len(calls(page)) == n0, "tapping a header chip sends nothing")
    page.evaluate(f"window.__push('sensor.{P}_cleaning_time', 'unavailable')")
    page.wait_for_timeout(100)
    chips = page.evaluate("() => [...document.querySelector('open-dreame-vacuum-card').shadowRoot.querySelectorAll('.stat')].map(c => c.title)")
    check(chips == ["Cleaned area"], f"cleaning time chip hidden when unavailable {chips}")
    page.evaluate(f"window.__push('sensor.{P}_cleaned_area', 'unknown')")
    page.wait_for_timeout(100)
    gone = page.evaluate("() => { const r = document.querySelector('open-dreame-vacuum-card').shadowRoot; return [r.querySelectorAll('.stat, .stats').length, !!r.querySelector('.hdr-side .bat')]; }")
    check(gone == [0, True], f"no chips (and no empty chip box) when both are missing; battery stays {gone}")
    check(not errors, f"no console errors (header chips) {errors}")
    ctx.close()

    browser.close()

print(f"\n{len(failures)} failure(s)")
sys.exit(1 if failures else 0)
