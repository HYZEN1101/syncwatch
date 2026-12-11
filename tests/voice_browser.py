"""Optional real Chromium test. Start the built server, then run this file.
Requires Python playwright and a Chromium installation (CHROMIUM_PATH optional).
Uses a synthetic microphone; no actual physical microphone is recorded.
"""
import os
from playwright.sync_api import sync_playwright

BASE_URL = os.environ.get("SYNCWATCH_TEST_URL", "http://localhost:3000")

with sync_playwright() as p:
    args = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
            "--allow-loopback-in-peer-connection", "--disable-features=WebRtcHideLocalIpsWithMdns"]
    browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH") or None,
                                headless=True, args=args)
    context = browser.new_context(permissions=["microphone"])
    context.add_init_script("""
      window.pcs = []; window.sockets = []; window.micRequests = 0;
      const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = (...args) => { micRequests++; return get(...args); };
      const RTC = window.RTCPeerConnection;
      window.RTCPeerConnection = class extends RTC {
        constructor(...args) { super(...args); pcs.push(this); }
      };
      const WS = window.WebSocket;
      window.WebSocket = class extends WS {
        constructor(...args) { super(...args); sockets.push(this); }
      };
    """)

    def lobby(name):
        page = context.new_page()
        page.goto(BASE_URL)
        page.get_by_placeholder("Enter your nickname").fill(name)
        return page

    def connected(*pages):
        for page in pages:
            page.wait_for_function("pcs.some(pc => pc.connectionState === 'connected')", timeout=20000)
            page.wait_for_function("document.querySelector('audio[data-voice-peer]')?.currentTime > 0", timeout=10000)
            page.wait_for_function("""async () => {
              const pc = pcs.find(pc => pc.connectionState === 'connected');
              return [...(await pc.getStats()).values()].some(s =>
                s.type === 'inbound-rtp' && s.kind === 'audio' && s.bytesReceived > 0);
            }""")

    a = lobby("Alice")
    a.get_by_text("Create room", exact=False).first.click()
    a.locator("#tour-voice-bar").wait_for()
    code = a.evaluate("sessionStorage.getItem('sw_code')")
    b = lobby("Bob")
    b.get_by_placeholder("ABCDEF").fill(code)
    b.get_by_text("Join room", exact=True).click()
    b.locator("#tour-voice-bar").wait_for()
    a.get_by_title("Join voice chat").click()
    a.wait_for_function("micRequests === 1")
    assert b.evaluate("micRequests") == 0
    b.get_by_title("Join voice chat").click()
    connected(a, b)

    a.get_by_title("Mute", exact=True).click()
    assert not a.evaluate("pcs.find(pc => pc.connectionState === 'connected').getSenders()[0].track.enabled")
    a.get_by_title("Unmute", exact=True).click()
    b.get_by_text("Leave voice", exact=True).click()
    a.wait_for_function("!document.querySelector('audio[data-voice-peer]')")
    assert b.evaluate("pcs.every(pc => pc.connectionState === 'closed')")
    b.get_by_title("Join voice chat").click()
    connected(a, b)

    # Reconnect host while guest remains. Verify a new peer ID, same room,
    # recovered audio, and no new mic permission request.
    old_id = a.evaluate("sessionStorage.getItem('sw_id')")
    a.evaluate("sockets.find(s => s.readyState === WebSocket.OPEN).close()")
    a.wait_for_function("oldId => sessionStorage.getItem('sw_id') !== oldId", arg=old_id)
    assert a.evaluate("sessionStorage.getItem('sw_code')") == code
    connected(a, b)
    assert a.evaluate("micRequests") == 1

    # Moderator mute is enforced without remotely turning the mic back on.
    a.get_by_role("button", name="Mute", exact=True).click()
    b.wait_for_function("pcs.find(pc => pc.connectionState === 'connected').getSenders()[0].track.enabled === false")
    a.wait_for_function("document.querySelector('audio[data-voice-peer]').muted")
    a.get_by_role("button", name="Allow unmute").click()
    b.get_by_title("Unmute", exact=True).click()
    assert b.evaluate("pcs.find(pc => pc.connectionState === 'connected').getSenders()[0].track.enabled")
    a.get_by_text("Disable voice", exact=True).click()
    for page in (a, b):
        page.wait_for_function("!document.querySelector('audio[data-voice-peer]') && pcs.every(pc => pc.connectionState === 'closed')")
        assert page.get_by_title("Join voice chat").is_disabled()
    a.get_by_text("Enable voice", exact=True).click()
    a.get_by_title("Join voice chat").click()
    b.get_by_title("Join voice chat").click()
    connected(a, b)
    b.locator("#tour-leave-btn").click()
    a.wait_for_function("!document.querySelector('audio[data-voice-peer]')")
    print("PASS: two-way audio RTP, explicit opt-in, mute, voice rejoin, host reconnect, moderator mute, room voice lock, room leave")
    browser.close()
