#!/usr/bin/env python3
"""Render the mockups in headless Chrome, screenshot them, and fail loudly on a JS error.

A page counts as rendered only at over 600 innerText chars with no collected error, so a
mockup whose script threw exits non-zero rather than shipping a blank screenshot.
"""
import base64, json, os, pathlib, subprocess, sys, time, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(ROOT, 'scripts'))
import websocket  # noqa: E402

PORT, DBG = 8841, 9441
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
PAGES = [
    ("milestones-M0",    "mockups/milestones.html",    None),
    ("milestones-M4a",   "mockups/milestones.html",    "document.querySelectorAll('nav button')[5].click()"),
    ("milestones-M11",   "mockups/milestones.html",    "document.querySelectorAll('nav button')[12].click()"),
    ("milestones-M14",   "mockups/milestones.html",    "document.querySelectorAll('nav button')[15].click()"),
    ("milestones-D1",    "mockups/milestones.html",    "document.querySelectorAll('nav button')[17].click()"),
    ("milestones-D3",    "mockups/milestones.html",    "document.querySelectorAll('nav button')[19].click()"),
    ("milestones-D5",    "mockups/milestones.html",    "document.querySelectorAll('nav button')[21].click()"),
    ("learning-live",    "mockups/learning-mode.html", None),
    ("learning-scrub",   "mockups/learning-mode.html", "document.getElementById('scrub').value=2;"
                                                       "document.getElementById('scrub').dispatchEvent(new Event('input'))"),
    ("learning-absent",  "mockups/learning-mode.html", "document.querySelector('[data-v=absent]').click()"),
    ("learning-matrix",  "mockups/learning-mode.html", "document.querySelector('[data-v=matrix]').click()"),
    # THE THEME PAGE ASSERTS ITS OWN PAINT, because `innerText > 600` cannot score it: the four
    # interiors and the palette table are the only script-built parts, and the static prose around
    # them clears 600 chars on its own — so a module that threw at load would render a page with
    # every annotation intact and four empty windows, and pass. Each row below dispatches an
    # `ErrorEvent` the collector above is already listening for, which is what turns a missing
    # paint into a FAIL. The assertions read a COMPUTED colour rather than the markup, since the
    # whole subject is which value got painted.
    #
    # EACH ASSERTION REPORTS ITS OWN THROW, and that is a fix rather than a belt: `ev` returns the
    # value of a `Runtime.evaluate` and discards its exception, so an assertion that reads through a
    # null node DIES BEFORE IT CAN DISPATCH and the row scores ok. Measured — a control truncating
    # the palette to two rows left `tr:nth-child(5) .ratio` absent, the read threw, and
    # `theme-palette` reported ok over the broken world it was pointed at. An assertion is inert
    # exactly when its subject is most broken, which is the lever-attached-to-nothing species
    # CLAUDE.md §Verification names.
    ("theme-apps-light", "mockups/theme.html",
     "(()=>{try{const el=document.getElementById('app-editor'),"
     "bg=el&&getComputedStyle(el).backgroundColor;"
     "if(bg!=='rgb(251, 253, 255)')throw Error('editor paper is '+bg+', expected the light paper');"
     "}catch(e){dispatchEvent(new ErrorEvent('error',{message:String(e.message)}))}})()"),
    ("theme-apps-dark",  "mockups/theme.html",
     "(()=>{try{document.querySelector('[data-scheme=dark]').click();"
     "const el=document.getElementById('app-top'),bg=el&&getComputedStyle(el).backgroundColor;"
     "if(bg!=='rgb(16, 21, 27)')throw Error('top paper is '+bg+', expected the dark paper');"
     "}catch(e){dispatchEvent(new ErrorEvent('error',{message:String(e.message)}))}})()"),
    # THE LOWER TWO WINDOWS NEED THEIR OWN SHOT, because the page is taller than the viewport and
    # the four interiors cannot share one frame. These are the two the brief named — the file
    # directory and the task manager — and they are also where the darkened bands land.
    ("theme-files-light", "mockups/theme.html",
     "(()=>{try{document.getElementById('app-files').scrollIntoView({block:'start'});"
     "const el=document.getElementById('app-top'),bg=el&&getComputedStyle(el).backgroundColor;"
     "if(bg!=='rgb(247, 250, 253)')throw Error('top paper is '+bg+', expected the light paper');"
     "}catch(e){dispatchEvent(new ErrorEvent('error',{message:String(e.message)}))}})()"),
    ("theme-files-dark",  "mockups/theme.html",
     "(()=>{try{document.querySelector('[data-scheme=dark]').click();"
     "document.getElementById('app-files').scrollIntoView({block:'start'});"
     "const el=document.getElementById('app-files'),bg=el&&getComputedStyle(el).backgroundColor;"
     "if(bg!=='rgb(18, 22, 28)')throw Error('files paper is '+bg+', expected the dark paper');"
     "}catch(e){dispatchEvent(new ErrorEvent('error',{message:String(e.message)}))}})()"),
    ("theme-palette",    "mockups/theme.html",
     "(()=>{try{document.querySelector('#tabs [data-v=palette]').click();"
     # THE FIGURES ARE COUNTED AND NOT INDEXED BY POSITION. `tr:nth-child(5) .ratio` was the first
     # spelling and it is a sentinel in the wrong place: it says "row 5 carries a number", so
     # inserting a row above it — the wallpaper surface, which has no ratio of its own — fails over
     # a page whose arithmetic is perfectly correct. What the clause is about is that the ratios
     # were COMPUTED, and a floor-bearing row is the one that always has a number to show.
     "const rows=document.querySelectorAll('#paltable tr').length,"
     "figs=[...document.querySelectorAll('#paltable .ratio.pass, #paltable .ratio.fail')]"
     ".map(c=>c.textContent),"
     "numeric=figs.filter(r=>/^[0-9]+\\.[0-9]{2}$/.test(r)).length;"
     "if(rows<18||numeric<10)"
     "throw Error('palette table is '+rows+' rows with '+numeric+' computed ratios of '"
     "+figs.length+' floor-bearing cells');"
     # AND NO ROW IS BELOW ITS OWN FLOOR, which is the page's contrast claim made assertable: a
     # proposed value that reads well to the eye and fails SC 1.4.3 is exactly the defect a
     # screenshot cannot show. A `.fail` cell names its own row in the message.
     "const bad=[...document.querySelectorAll('#paltable .ratio.fail')]"
     ".map(c=>c.closest('tr').querySelector('.role').textContent+' '+c.textContent);"
     "if(bad.length)throw Error('below floor: '+bad.join(', '));"
     "}catch(e){dispatchEvent(new ErrorEvent('error',{message:String(e.message)}))}})()"),
    ("theme-switch",     "mockups/theme.html",
     "document.querySelector('#tabs [data-v=switch]').click()"),
    ("theme-mech",       "mockups/theme.html",
     "document.querySelector('#tabs [data-v=mech]').click()"),
]

srv = subprocess.Popen([sys.executable, os.path.join(ROOT, 'scripts', 'serve.py'),
                        '--port', str(PORT), '--root', ROOT],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.2)
subprocess.run(["rm", "-rf", "/tmp/mockprof"])
ch = subprocess.Popen([CHROME, "--headless=new", f"--remote-debugging-port={DBG}",
                       "--user-data-dir=/tmp/mockprof", "--no-first-run",
                       "--enable-unsafe-swiftshader", "about:blank"],
                      stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(3)
bad = []
try:
    tg = json.load(urllib.request.urlopen(f"http://127.0.0.1:{DBG}/json"))
    ws = websocket.create_connection([x for x in tg if x["type"] == "page"][0]["webSocketDebuggerUrl"],
                                     timeout=60)
    n = [0]

    def send(m, p=None):
        n[0] += 1
        ws.send(json.dumps({"id": n[0], "method": m, "params": p or {}}))
        while True:
            r = json.loads(ws.recv())
            if r.get("id") == n[0]:
                return r

    send("Page.enable"); send("Runtime.enable"); send("Log.enable")
    send("Emulation.setDeviceMetricsOverride",
         {"width": 1240, "height": 880, "deviceScaleFactor": 2, "mobile": False})

    def ev(e):
        return send("Runtime.evaluate", {"expression": e, "returnByValue": True}) \
            .get("result", {}).get("result", {}).get("value")

    for name, url, extra in PAGES:
        send("Page.navigate", {"url": f"http://127.0.0.1:{PORT}/{url}"})
        time.sleep(2.0)
        ev("window.__errs=[];addEventListener('error',e=>window.__errs.push(String(e.message)));"
           "addEventListener('unhandledrejection',e=>window.__errs.push(String(e.reason)))")
        if extra:
            ev(extra)
            time.sleep(0.6)
        chars = ev("document.body.innerText.length") or 0
        errs = ev("JSON.stringify(window.__errs||[])")
        shot = send("Page.captureScreenshot", {"format": "png"})["result"]["data"]
        pathlib.Path(os.path.join(HERE, f"{name}.png")).write_bytes(base64.b64decode(shot))
        ok = chars > 600 and errs == "[]"
        print(f"  {'ok  ' if ok else 'FAIL'} {name:18} innerText {chars:5} chars   errors {errs}")
        if not ok:
            bad.append(name)
finally:
    ch.terminate(); srv.terminate()

print(f"\n{len(PAGES) - len(bad)}/{len(PAGES)} pages rendered clean")
sys.exit(1 if bad else 0)
