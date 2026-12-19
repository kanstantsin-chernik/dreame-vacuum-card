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


OVERLAY = """() => { const r = document.querySelector('open-dreame-vacuum-card').shadowRoot;
  const alpha = (c) => { const m = c.match(/\\/\\s*([\\d.]+)\\)$|rgba\\([^)]*,\\s*([\\d.]+)\\)$/); return m ? parseFloat(m[1] ?? m[2]) : 1; };
  const black = (c) => /^rgba?\\(0, 0, 0[,)]|^color\\(srgb 0 0 0[ )]/.test(c);
  const css = [...r.querySelectorAll('style')].map(s => s.textContent).join('');
  const rules = css.match(/svg[^{}]*\\{[^}]*\\}/g) || [];
  return { mix: rules.filter(x => /fill:[^;}]*color-mix/.test(x)),
    sel: [...r.querySelectorAll('#ov .sel')].map(e => { const s = getComputedStyle(e);
      return { fill: s.fill, black: black(s.fill), a: alpha(s.fill) * parseFloat(s.fillOpacity) * parseFloat(s.opacity) }; }) }; }"""


def check_overlay(page, label, n):
    """Selected rooms must be a translucent accent tint, never opaque black (an unparsable SVG fill is black)."""
    o = page.evaluate(OVERLAY)
    sel = o["sel"]
    check(len(sel) == n and all(not x["black"] and 0.15 <= x["a"] <= 0.6 for x in sel),
          f"selected-room overlay is a translucent tint, not opaque black ({label}) {sel}")
    check(not o["mix"], f"map overlay fills don't need color-mix() (black on Chrome < 111) {o['mix']}")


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
    check_overlay(page, "phone light", 2)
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

    # ---- Settings > Maintenance: "Reload integration" (admin only, confirm, one reload_config_entry call)
    RELOAD = 'button[data-act="reload-entry"]'
    ctx, page, errors = open_page(browser, 412, 915, "tab=settings")
    btn = page.locator(f"open-dreame-vacuum-card >> {RELOAD}")
    check(btn.count() == 1 and "Reload integration" in btn.inner_text(), "admin sees the Reload integration button")
    grp = page.evaluate("""() => { const b = document.querySelector('open-dreame-vacuum-card').shadowRoot.querySelector('[data-act="reload-entry"]');
      return { cls: b.className, icon: b.querySelector('ha-icon').getAttribute('icon'), head: b.closest('.group').querySelector('.gh').textContent.trim() }; }""")
    check(grp == {"cls": "act", "icon": "mdi:reload", "head": "Maintenance"}, f"button is a station-style action in a Maintenance group {grp}")
    first = page.evaluate("""() => { const t = document.querySelector('open-dreame-vacuum-card').shadowRoot.getElementById('tab');
      return !!t.firstElementChild && !!t.firstElementChild.querySelector('[data-act="reload-entry"]'); }""")
    check(first, "Maintenance group with Reload integration is the first item of the Settings tab")
    n0 = len(calls(page))
    btn.click()
    page.wait_for_timeout(100)
    txt = page.locator("open-dreame-vacuum-card >> #dlg").inner_text()
    check(page.locator("open-dreame-vacuum-card >> #dlg").is_visible() and "Reload the Dreame integration?" in txt
          and "Not now" in txt and "Reload" in txt, f"reload asks for confirmation {txt!r}")
    click_card(page, '#dlg-btns button[data-v="0"]')
    page.wait_for_timeout(200)
    check(len(calls(page)) == n0 and not page.locator("open-dreame-vacuum-card >> #dlg").is_visible(), "Not now closes without a call")
    page.evaluate("window.__callDelay = 600")
    btn.click()
    page.wait_for_timeout(100)
    click_card(page, '#dlg-btns button[data-v="1"]')
    page.wait_for_timeout(150)
    busy = page.locator(f"open-dreame-vacuum-card >> {RELOAD}")
    check(busy.is_disabled() and "Reloading…" in busy.inner_text(), f"button is disabled and says Reloading… while pending {busy.inner_text()!r}")
    page.wait_for_timeout(800)
    page.evaluate("window.__callDelay = 0")
    got = calls(page)[n0:]
    check(got == [{"domain": "homeassistant", "service": "reload_config_entry", "data": {"entry_id": "entry-dreame"}}],
          f"Reload makes exactly one reload_config_entry call, by config entry id {got}")
    after = page.locator(f"open-dreame-vacuum-card >> {RELOAD}")
    check(after.is_enabled() and "Reload integration" in after.inner_text(), "button is enabled again after the reload")
    # a failed call shows the card's error toast and re-enables the button
    page.evaluate("window.__callFail = 'Unauthorized'")
    after.click()
    page.wait_for_timeout(100)
    click_card(page, '#dlg-btns button[data-v="1"]')
    page.wait_for_timeout(200)
    toast = page.evaluate("() => { const t = document.querySelector('open-dreame-vacuum-card').shadowRoot.getElementById('toast'); return [t.className, t.textContent]; }")
    check("bad" in toast[0] and "Failed: Unauthorized" in toast[1], f"failed reload shows the error toast {toast}")
    check(page.locator(f"open-dreame-vacuum-card >> {RELOAD}").is_enabled(), "button is enabled again after a failure")
    check(not errors, f"no console errors (reload integration) {errors}")
    ctx.close()
    # the config entry id comes from the vacuum's device; entity_id is only the fallback when none resolves
    for devices, want, label in [
        ("future", {"entry_id": "entry-dreame"}, "device with only config_entry_id (deprecated fields removed)"),
        ("legacy", {"entry_id": "entry-dreame"}, "older device registry: the only config_entries item"),
        ("multi", {"entry_id": "entry-dreame"}, "device with several config entries uses its primary entry"),
        ("ambiguous", {"entity_id": f"vacuum.{P}"}, "several config entries and no primary fall back to entity_id"),
        ("none", {"entity_id": f"vacuum.{P}"}, "no device registry falls back to entity_id"),
    ]:
        ctx, page, errors = open_page(browser, 412, 915, f"tab=settings&devices={devices}")
        n0 = len(calls(page))
        click_card(page, RELOAD)
        page.wait_for_timeout(100)
        click_card(page, '#dlg-btns button[data-v="1"]')
        page.wait_for_timeout(200)
        got = calls(page)[n0:]
        check(got == [{"domain": "homeassistant", "service": "reload_config_entry", "data": want}], f"reload: {label} {got}")
        check(not errors, f"no console errors (reload, devices={devices}) {errors}")
        ctx.close()
    ctx, page, errors = open_page(browser, 412, 915, "tab=settings&user=guest")
    check(page.locator("open-dreame-vacuum-card >> .sgroup").count() > 0, "settings tab renders for a non-admin")
    check(page.locator(f"open-dreame-vacuum-card >> {RELOAD}").count() == 0
          and "Maintenance" not in page.locator("open-dreame-vacuum-card >> #tab").inner_text(), "non-admin does not see Reload integration")
    check(not errors, f"no console errors (non-admin settings) {errors}")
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
            for selected in [0, 2]:
                if selected:
                    tap_map(page, -4650, 1475)
                    tap_map(page, -3450, -4250)
                    if w == 412:
                        check_overlay(page, f"{w}px {theme}", 2)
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

    browser.close()

print(f"\n{len(failures)} failure(s)")
sys.exit(1 if failures else 0)
