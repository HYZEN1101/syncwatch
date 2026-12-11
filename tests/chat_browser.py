"""Two-browser UI regression; run with the built server, like voice_browser.py."""
import os
from playwright.sync_api import sync_playwright, expect

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH") or None, headless=True)
    context = browser.new_context(viewport={"width": 1200, "height": 800})
    url = os.environ.get("SYNCWATCH_TEST_URL", "http://localhost:3000")
    def lobby(name):
        page = context.new_page()
        page.goto(url)
        page.get_by_placeholder("Enter your nickname").fill(name)
        return page
    a = lobby("Alice")
    a.get_by_text("Create room", exact=False).first.click()
    a.locator("#tour-chat-panel").wait_for()
    code = a.evaluate("sessionStorage.getItem('sw_code')")
    b = lobby("Bob")
    b.get_by_placeholder("ABCDEF").fill(code)
    b.get_by_text("Join room", exact=True).click()
    b.locator("#tour-chat-panel").wait_for()
    def send(page, text):
        inp = page.locator(".chat-input-row input")
        inp.fill(text)
        inp.press("Enter")
    long_message = "x" * 450
    send(a, long_message)
    expect(b.locator(".bubble-peer")).to_contain_text(long_message)
    b.locator(".chat-msg-row").filter(has_text=long_message).hover()
    b.get_by_title("Reply", exact=True).last.click()
    expect(b.locator(".chat-input-row input")).to_be_focused()
    b.locator(".chat-input-row input").fill("reply")
    b.locator(".chat-input-row input").press("Enter")
    expect(a.locator(".bubble-peer")).to_contain_text("reply")
    for page in (a, b):
        assert page.locator(".chat-log").evaluate("(el) => el.scrollWidth <= el.clientWidth + 1")
    a.reload()
    expect(a.locator(".bubble-self")).to_contain_text(long_message, timeout=15000)
    expect(a.locator(".bubble-peer")).to_contain_text("reply")
    # Whimsy setting must include the other participant as well.
    a.locator("#tour-whimsy-btn").click()
    expect(a.locator(".bubble-peer")).to_have_class("bubble-peer chat-rainbow")
    a.get_by_label("Whimsy bubbles").select_option("self")
    expect(a.locator(".bubble-peer")).to_have_class("bubble-peer")
    expect(a.locator(".bubble-self")).to_have_class("bubble-self chat-rainbow")
    # Resize normal panel, preserve its width independently of fullscreen.
    side = a.locator(".room-chat-side")
    handle = a.locator(".chat-resize")
    bbox = handle.bounding_box()
    a.mouse.move(bbox["x"]+2, bbox["y"]+50)
    a.mouse.down(); a.mouse.move(20, bbox["y"]+50); a.mouse.up()
    a.wait_for_timeout(250)
    normal_width = side.bounding_box()["width"]
    assert normal_width <= 600 and normal_width >= 590, normal_width
    a.locator(".chat-bubble-toggle").click()
    expect(side).to_have_class("room-chat-side  closed ")
    a.locator(".chat-bubble-toggle").click()
    a.locator("#tour-fullscreen-btn").click()
    expect(side).to_be_hidden()
    a.locator(".chat-bubble-toggle").click()
    expect(side).to_be_visible()
    box = side.bounding_box()
    assert box["width"] <= 600 and box["height"] <= 400
    assert box["width"] != normal_width
    handle = a.locator(".chat-resize")
    bbox = handle.bounding_box()
    a.mouse.move(bbox["x"]+2, bbox["y"]+50)
    a.mouse.down(); a.mouse.move(20, bbox["y"]+50); a.mouse.up()
    a.wait_for_timeout(250)
    assert side.bounding_box()["width"] <= 600
    vertical = a.locator(".chat-resize-vertical").bounding_box()
    a.mouse.move(vertical["x"]+40,vertical["y"]+2)
    a.mouse.down(); a.mouse.move(vertical["x"]+40,vertical["y"]+120); a.mouse.up()
    assert side.bounding_box()["height"] < box["height"]
    a.locator(".chat-bubble-toggle").click()
    expect(side).to_be_hidden()
    a.locator("#tour-fullscreen-btn").click()
    expect(side).to_be_visible()
    a.wait_for_timeout(250)
    assert abs(side.bounding_box()["width"]-normal_width) <= 2
    # Moderator controls
    a.get_by_text("Disable chat", exact=True).click()
    expect(b.locator(".chat-input-row input")).to_be_disabled()
    a.get_by_text("Enable chat", exact=True).click()
    expect(b.locator(".chat-input-row input")).to_be_enabled()
    a.get_by_text("Disable voice", exact=True).click()
    expect(b.get_by_title("Join voice chat")).to_be_disabled()
    a.get_by_text("Enable voice", exact=True).click()
    expect(b.get_by_title("Join voice chat")).to_be_enabled()
    a.get_by_role("button", name="Mute", exact=True).click()
    expect(b.locator("#tour-voice-bar")).to_contain_text("Muted by host")
    a.get_by_role("button", name="Allow unmute").click()
    a.once("dialog", lambda d: d.accept())
    a.get_by_role("button", name="Make host").click()
    expect(b.get_by_text("Disable chat", exact=True)).to_be_visible()
    expect(a.get_by_text("Disable chat", exact=True)).to_have_count(0)
    b.reload()
    expect(b.get_by_text("Disable chat", exact=True)).to_be_visible(timeout=15000)
    # Kick returns to lobby and clears session.
    b.once("dialog", lambda d: d.accept())
    a.on("dialog", lambda d: d.accept())
    b.get_by_role("button", name="Kick", exact=True).click()
    expect(a.get_by_placeholder("Enter your nickname")).to_be_visible(timeout=15000)
    assert a.evaluate("sessionStorage.getItem('sw_resume_token')") is None
    print("PASS: reply focus, long message overflow, refresh ownership, Whimsy, collapse/resize/fullscreen, moderation/transfer/kick")
    browser.close()
