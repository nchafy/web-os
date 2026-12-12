#!/usr/bin/env python3
"""DOES THE DEPLOYED ORIGIN EVER 404 AN OBJECT THAT EXISTS, six requests at a time?

A failing boot carried `exit 1 / errno 29 (EIO) / rows 0`, `seed: null`, and ONE 404 in the page
log. EIO is what `mountProvider` answers when a provider cannot serve a row, so the question is
whether the origin itself intermittently refuses a manifest object — and whether six in flight,
which `READ_CONCURRENCY` now issues, is what provokes it.

A browser User-Agent is mandatory and is not cosmetic: Cloudflare's bot rules answer `Python-urllib`
with 403 on `src/bin/*.mjs`, measured side by side as urllib 403 against a browser UA 200 with
15,047 B. A rig without it measures the bot rule and reports it as the product.
"""
from __future__ import annotations
import collections, concurrent.futures as cf, pathlib, re, sys, urllib.error, urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[2]
ORIGIN = sys.argv[1] if len(sys.argv) > 1 else "https://nickchafy.com"
ROUNDS = int(sys.argv[2]) if len(sys.argv) > 2 else 6
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36")

src = (ROOT / "src/kernel/providerfs.mjs").read_text()
paths = re.findall(r'path:\s*"([^"]+)"', src)
if not paths:
    sys.exit("no `path:` rows parsed from providerfs.mjs - the rig is stale, not the origin")
print("%d manifest rows, %d round(s), 6 in flight, against %s" % (len(paths), ROUNDS, ORIGIN))


def get(path: str) -> tuple[str, int, int, str]:
    url = "%s/%s" % (ORIGIN, path.lstrip("/"))
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Range": "bytes=0-63"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return path, r.status, len(r.read()), ""
    except urllib.error.HTTPError as e:
        return path, e.code, -1, "HTTPError %s" % e.reason
    except Exception as e:                      # noqa: BLE001 - the name IS the finding
        return path, -1, -1, "%s: %s" % (type(e).__name__, e)


codes: collections.Counter[int] = collections.Counter()
bad: list[tuple[str, int, int, str]] = []
for rnd in range(ROUNDS):
    with cf.ThreadPoolExecutor(max_workers=6) as ex:
        for path, status, n, why in ex.map(get, paths):
            codes[status] += 1
            if status not in (200, 206) or n == 0:
                bad.append((path, status, n, why))
    print("  round %d done" % rnd)

print("\nstatus histogram: %s" % dict(codes))
print("requests: %d   not-200/206-or-empty: %d" % (sum(codes.values()), len(bad)))
for path, status, n, why in bad[:20]:
    print("  BAD  %-44s status=%s bytes=%s  %s" % (path, status, n, why))
sys.exit(1 if bad else 0)
