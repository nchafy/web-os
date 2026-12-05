# 12 — how other browser-hosted OSes get a network and a browser, and what that would cost here

Taken 2026-12-04, on the owner's question: *"how do other web operating systems implement internet
browsing/connectivity? maybe we don't need to build the browser from base principles."*

The second half of that sentence is right, and the answer is cheaper than building a browser. The
first half has an answer nobody in this field escapes, and it is the finding this file exists for.

**Read `docs/research/11-webview-feasibility.md` first.** It measured the embedding half of this
question in both engines and its table is not repeated here. This file is the CONNECTIVITY half,
and it is desk research — **no measurement was taken for it**, which is the one thing separating it
from 11. What it proposes to measure is §9.

What this file does not re-derive: `docs/research/04-browser-linux-runtimes.md` already priced v86
and CheerpX as runtimes, already recorded that v86's networking "always needs an out-of-tab relay",
and already extracted WASI preview 1's syscall list and noted it has "no socket/bind/listen/connect".
This file extends those three rows rather than restating them.

## 1. The answer to the question under all the others: no, a browser cannot open a TCP socket

Not "not easily". There is no API. The evidence is not an absence — it is the shape of the
proposal that exists to fix it.

The **Direct Sockets API** is a real W3C/WICG specification defining `TCPSocket`, `UDPSocket` and
`TCPServerSocket` ([spec](https://wicg.github.io/direct-sockets/)). Two things about it decide this
question:

- Every one of those three interfaces carries the **`IsolatedContext`** extended attribute in its
  IDL, alongside `SecureContext`. An ordinary page is not an isolated context.
- The explainer is explicit about the intent: *"The API is planned to be available only in Isolated
  Web Apps"*, and *"This API is supposed to be used in Isolated Web Apps which employ a strict
  Content Security Policy"*
  ([explainer @ 30cbef8](https://github.com/WICG/direct-sockets/blob/30cbef8095aed7bc57d0cb8617fd27fa16235efa/docs/explainer.md)).
  The permissions-policy feature `direct-sockets` has a default allowlist of `'none'` for
  third-party frames, which the explainer says exists to prevent *"third party use by default"*.

An Isolated Web App is a signed, installed bundle — not a URL a reader opens. **So the thing this
project ships, a page served over HTTP that a reader navigates to, has no path to a TCP socket, and
the spec that grants one is scoped specifically to exclude it.**

The two transports a page *does* get are not sockets:

- **WebSocket** requires a cooperating peer by construction. RFC 6455 §1.3: *"the WebSocket
  client's handshake is an HTTP Upgrade request"*, and *"the server has to prove to the client that
  it received the client's WebSocket handshake"*; §4.2.2 makes the server's reply mandatory, and a
  failed handshake means *"the connection will not be established, and WebSocket frames will not be
  sent"* ([RFC 6455](https://www.rfc-editor.org/rfc/rfc6455)). A WebSocket cannot speak to an SMTP
  server, an SSH server, or a web server that does not know about WebSockets. It reaches software
  written to answer it.
- **`fetch`** reaches HTTP(S) only, and only where the far end cooperates with CORS.

**That is why every system in §2 through §5 that has real networking ships a relay.** Not one of
them found a way around this. The relay is the architecture, not an implementation detail of it.

## 2. v86 and JSLinux — real IP networking, and a proxy in every configuration

**v86** has four documented backends and the list is the whole argument
([networking.md @ 315b2b0](https://github.com/copy/v86/blob/315b2b0b758703ef0e6cc7b4088d6068f83f3c20/docs/networking.md)):

| backend | browser side | server side | reaches |
| --- | --- | --- | --- |
| `inbrowser` | virtual ethernet between guests | **none** | other v86 guests in the same tab only |
| `wsproxy` | `ws://` / `wss://` | a WebSocket proxy giving *"raw ethernet services to guests"* | anything, via the proxy |
| `wisp` | `wisp://` / `wisps://` | a Wisp server (`wisp-js`, `epoxy-tls`) | TCP (the doc notes UDP is not yet implemented) |
| `fetch` | the browser's own `fetch` | a CORS proxy unless the target cooperates | HTTP(S) only |

The only backend needing no server is the only one that reaches nothing: *"It works standalone
without a proxy server, but it also does not provide any access to external networks."* And for the
`fetch` backend, *"a CORS proxy server must be used to provide access to HTTP servers on the open
Internet."* So v86 gives a guest a real network interface, real DNS and a real TCP stack — and every
packet leaves through somebody's server.

**JSLinux** is the same shape stated more plainly. Bellard's own technical notes: *"Access to
Internet is possible inside the emulator"* and *"It uses the websocket VPN offered by Benjamin
Burns"* ([bellard.org/jslinux/tech.html](https://bellard.org/jslinux/tech.html)). The page records
the cost of borrowing somebody else's relay rather than running one: *"The bandwidth is capped to
40 kB/s and at most two connections are allowed per public IP address."*

**Read that cap as the price of the cheap option.** A borrowed relay is a dependency on a stranger's
goodwill with a rate limit attached, which `docs/research/04` already found for CheerpX's engine CDN
and rejected on the same grounds.

## 3. WebVM / CheerpX — the Tailscale route, and it is still a relay with a login

This is the one usually described as having solved networking, so it is worth being exact. WebVM's
README says *"WebVM supports **Tailscale** integration. So your browser VM can reach your private
network and, with an exit node, the public internet too"*, and lists Tailscale as a *"VPN networking
layer"*
([README @ ae9100c](https://github.com/leaningtech/webvm/blob/ae9100cd0778af7ca92723b7414da55ac04a8782/README.md)).
What that actually requires, from the same README:

- A **Tailscale account** — you *"create a free account at tailscale.com if needed"*, or supply an
  auth key in the URL fragment.
- An **exit node** for the public internet: you *"set up an Exit Node on another device in your
  Tailscale network"*. Without one, the VM reaches your private tailnet and not the web.
- A **control plane**. A self-hosted one (headscale) needs yet another server in front of it,
  because *"Headscale does not add CORS headers by default, you will need a proxy in front of it."*

And even then it is not a full IP stack. The same README warns that *"Some low-level networking
operations (especially ICMP used by `ping`) are not currently available in this environment. For
connectivity checks, use `curl` or `wget`."* **The most capable networking in this survey still
cannot run `ping`** — worth knowing before a milestone promises one.

So Tailscale-in-the-browser is not an exception to §1. It is a relay with better engineering: the
exit node is the relay, the tailnet is the authorization model, and the browser still speaks
WebSocket to reach it. **Its genuine advantage over a Wisp server is that the trust model is
explicit** — a reader supplies their own credentials and their own exit node, so the project
operates no egress and sees no traffic. Its disadvantage is that it is useless until the reader has
done all three steps, and `docs/research/04` separately disqualifies the CheerpX engine on licence
grounds (clause 1.4(b) restricts a Business to *"technical evaluation and testing"*), which is
independent of networking and already decided.

## 4. What the standards bodies handed a sandboxed process: a capability, and no ambient network

Two data points, and they agree with this project's own invariant closely enough to be worth
quoting at the owner.

**Emscripten** emulates POSIX sockets rather than providing them. Its networking documentation:
*"By default Emscripten attempts to emulate such connections to take place over the WebSocket
protocol instead"*, and you *"will need to use something like WebSockify on the server side"*. The
higher-fidelity mode is a frank proxy — `tools/websocket_to_posix_proxy/` works by *"proxying all
POSIX Sockets API calls from the browser to the Emscripten POSIX Sockets proxy server"*, which the
docs describe as slow and mainly for testing and debugging
([emscripten networking](https://emscripten.org/docs/porting/networking.html)). **A `connect(2)` in
a browser is an RPC to a server that calls `connect(2)` for you.** There is no third option.

**wasi-sockets** decided the permission model the way this project decided its own. The proposal is
Phase 3 and its repository has been merged into `WebAssembly/WASI` and archived
([proposals/sockets @ 41d0de8](https://github.com/WebAssembly/WASI/tree/41d0de898ec7568e032129156a3bc567d7ebea5d/proposals/sockets)).
Its README states:

> *"Wasm modules can not open sockets by themselves without a network capability handle."*
> *"Unlike BSD sockets, WASI sockets require capability handles to create sockets and perform
> domain name lookups."*
> *"Even with capability handles, WASI implementations should deny all network access by default."*

Denied operations return `EACCES`. The WIT modules are `wasi-socket.wit`, `wasi-socket-ip.wit`,
`wasi-socket-tcp.wit`, `wasi-socket-udp.wit` and `wasi-ip-name-lookup.wit`. The proposal
deliberately leaves *how* a host grants the handle unspecified; `GrantingAccess.md` sketches
`--allow-outbound=tcp://example.com:80`-style flags and labels itself *"just spitballing"* and
*"not an official recommendation of any kind"*
([GrantingAccess.md @ 41d0de8](https://github.com/WebAssembly/WASI/blob/41d0de898ec7568e032129156a3bc567d7ebea5d/proposals/sockets/GrantingAccess.md)).

**UNSOURCED, and deliberately not claimed:** whether `wasi:sockets` shipped as part of the WASI 0.2
/ Preview 2 release. The `WebAssembly/WASI` README reachable today does not list proposals or
versions, and I did not find a release manifest naming it. The Phase 3 status above is sourced; the
"is it in 0.2" question is not, and a reader needing it should check the release notes rather than
this line.

**Why this matters more than the socket question.** `src/libos/lockdown.mjs` strips `WebSocket`,
`fetch` and `XMLHttpRequest` from a process realm, so this project has already taken wasi-sockets'
position by construction: deny by default, and a capability arrives as a syscall. **Whatever is
decided in §8, the ABI shape is settled and corroborated** — a `sock_*` call family handing a
process an fd, with the kernel holding the transport. `WebSocket` is absent from a process's realm
and present in the kernel's Worker, which is the same split the surface already uses (D31).

## 5. The proxy family — what it does to a URL, and the one thing it cannot do

These exist for censorship circumvention, which means they are optimized for *browsing* and
indifferent to sockets.

**Wisp** is the transport the rest of this family sits on, and it is the cleanest thing in this
survey: *"a low-overhead, easy to implement protocol for proxying multiple TCP/UDP sockets over a
single websocket"*
([protocol.md @ f01af89](https://github.com/MercuryWorkshop/wisp-protocol/blob/f01af89902f48c720f9c2f5c9c2404194f01856e/protocol.md)).
Four packet types — `CONNECT` (0x01), `DATA` (0x02), `CONTINUE` (0x03), `CLOSE` (0x04) — each with a
one-byte type and a four-byte client-chosen stream id. `CONNECT` carries a stream type (TCP or UDP),
a destination port and a UTF-8 hostname; the server *"must immediately try to establish a TCP/UDP
socket to the specified hostname and port"*, and `CONTINUE` is per-stream flow control telling the
client how much the server will buffer.

**That is a syscall ABI with a different name.** Stream ids are fds, `CONNECT` is `connect(2)`,
`CONTINUE` is backpressure, and the multiplex over one WebSocket is exactly what this project would
have to write anyway. If a relay is ever chosen, Wisp is the wire format to adopt rather than
invent — it is ~4 packet types, it already has server implementations, and it is what v86 and Puter
both speak.

**Ultraviolet** is the rewriting half, and it is the one to be careful about. It is *"A sophisticated
proxy used for evading internet censorship or accessing websites in a controlled sandbox"* that
*"intercepts HTTP requests with a service worker"*
([repo](https://github.com/titaniumnetwork-dev/Ultraviolet)). Its own README says the project is
*"fully unsupported!"* and has been *"superseded by Scramjet"*, and that the repo *"can be built, but
it can't be deployed to any services"*. Its v3 uses `bare-mux`, which implies a Bare-compatible
backend. **Scramjet**, the successor, self-describes as *"a versatile web proxy designed to bypass
internet censorship"* and *"an experimental interception-based web proxy"*
([repo](https://github.com/MercuryWorkshop/scramjet)).

The mechanism, stated carefully because the READMEs do not spell it out: a service worker on the
proxy's own origin intercepts requests, and the target URL is carried inside a URL on that origin,
with HTML/CSS/JS rewritten so that the page's own links, imports and `fetch` calls stay inside the
interception. **I could not source the exact URL encoding from either README** — Ultraviolet lists
*"URL encoding settings for added security"* as a feature and no more — so treat the encoding as
unsourced; the *service-worker interception* is sourced and is the part that matters.

**What this family buys and what it costs.** It buys browsing — a page renders, links work,
subresources load — without any ABI for sockets. It costs the thing a rewriting proxy always costs:
every site is served from one origin, so the browser's own same-origin policy no longer separates
two sites a reader has open, and every page's cookies land in one jar. It is a *deliberate*
sandbox-breaker, which is the opposite of this project's stated direction. And it still needs a
server: a Bare or Wisp backend.

## 6. The shell-style web desktops — and Puter is the exception that proves §1

The owner's framing asked for these as a contrast. They are, but one of them is far more
instructive than the contrast suggests.

**OS.js** is *"an open-source web desktop platform with a window manager, application APIs, GUI
toolkit, filesystem abstractions and much more"* ([repo](https://github.com/os-js/OS.js)), installed
with `npm run serve` on `http://localhost:8000`. **daedalOS** is a *"Desktop environment in the
browser"*, MIT-licensed ([repo](https://github.com/DustinBrett/daedalOS)) — and it is worth noting
that it bundles v86 as a "Virtual x86" app, and that its Browser app *"Loads websites (w/CORS
support)"* with proxy support. **Even the unsandboxed web desktop with a browser app ships proxy
configuration**, because `fetch` to an arbitrary site does not work from a page.

`docs/research/01-daedalos.md` and `02-osjs.md` already cover both as desktops. **Where the
comparison is limited, plainly:** neither has a process boundary. An OS.js or daedalOS app is page
JavaScript — it already holds `fetch`, `WebSocket`, `indexedDB` and the DOM, because nothing took
them away. So "how do they do networking" has the trivial answer *they call `fetch`*, and it
transfers nothing to a system whose whole thesis is that an app holds only integers. That is the
predecessor's architecture and `CONTEXT.md` §4 records why it was abandoned. The useful signal from
them is narrower and still real: a *desktop* needs an HTTP client and a document viewer far more
often than it needs a socket.

**Puter is the instructive one.** It is *"an advanced, open-source, self-hostable internet
computer"*, AGPL-3.0 ([repo](https://github.com/HeyPuter/puter)). Its SDK offers apps two things
this project does not have:

- `puter.net.fetch()` — *"Securely fetches an HTTP or HTTPS resource without being bound by CORS
  restrictions"* ([docs](https://docs.puter.com/Networking/fetch/)).
- `puter.net.Socket` — *"Creates a raw TCP socket that can be used directly in the browser"*,
  constructed as `new puter.net.Socket(hostname, port)`
  ([docs](https://docs.puter.com/Networking/Socket/)).

**A raw TCP socket in a browser is exactly what §1 says does not exist, so the implementation is
the finding.** Neither doc page says how it works. The source does. `PSocket.js`'s own docstring
reads *"A raw TCP socket in the browser, tunnelled over the Wisp relay"*
([PSocket.js @ cc48b25](https://github.com/HeyPuter/puter/blob/cc48b2507491b5e728362fa5df65380e8c2493c3/src/puter-js/src/modules/networking/PSocket.js)),
and the module beside it is `epoxy.js`, which dynamically imports the epoxy Wisp client as WebAssembly
from a CDN (`https://puter-net.b-cdn.net/epoxy/affd9f5`). The relay is authenticated and metered:
`index.js` fetches `${puter.APIOrigin}/wisp/relay-token/create` with a `Bearer` token and gets back
`{ token, server }`
([networking/index.js, `main`](https://github.com/HeyPuter/puter/blob/main/src/puter-js/src/modules/networking/index.js)).

So the headline API is a Wisp client over a WebSocket to a server Puter runs, gated behind a login
and a per-connection relay token. **Puter did not escape the constraint; it absorbed the cost, and
then had to build an auth and accounting layer to survive it.** That second part is the warning: an
open egress relay is an open proxy, and the token endpoint is what Puter built because of it.

## 7. Does any of this survive COOP/COEP?

`scripts/serve.py` ships `Cross-Origin-Opener-Policy: same-origin` and
`Cross-Origin-Embedder-Policy: require-corp` because the syscall channel is a `SharedArrayBuffer`
(constraint 1). Taking each candidate against those two headers:

| candidate | survives `require-corp`? |
| --- | --- |
| WebSocket relay (Wisp, wsproxy, epoxy) | **Expected yes, and this must be measured** — see below |
| CORS-cooperating HTTP via `fetch` | **Expected yes**, same reading, same caveat |
| Same-origin rewriting proxy | **Yes.** Same-origin is the one world 11 measured green in both engines |
| `<iframe>` of an arbitrary site | **No.** Measured in 11: blocked in both engines under `require-corp` |
| WebRTC / WebTransport | Not governed by COEP, but see below — neither reaches a TCP server |

The reading behind "expected yes" is the spec, not a measurement. The cross-origin resource policy
internal check — Fetch §3.7 — sets `policy` to `same-origin` when the embedder policy value is
`require-corp` and the response sends no `Cross-Origin-Resource-Policy`, and then returns **blocked**
for a cross-origin response ([Fetch §3.7](https://fetch.spec.whatwg.org/#cross-origin-resource-policy-header)).
Two things keep a relay out of that: the section's own framing is that the header exists to require
the check *"when request's mode is `no-cors`"*, and the check is invoked from HTTP fetch only when
*"either request's response tainting or response's type is `opaque`"*. A WebSocket handshake has
request mode `"websocket"` and is established by a separate algorithm; a CORS-mode `fetch` against a
server sending `Access-Control-Allow-Origin` yields a `cors` response, not an opaque one.

**That is a reading of spec text and this repo does not ship readings.** `CLAUDE.md` records five
milestones lost to an engine disagreement that looked settled on paper, and 11 is the precedent for
measuring before designing. §9 is the probe.

**What `credentialless` would cost, and why it is not the lever here.** 11 measured that
`COEP: credentialless` plus `<iframe credentialless>` loads a cross-origin frame in Chrome and is
blocked in Firefox, and — the part that matters — **cross-origin isolation and `SharedArrayBuffer`
survived every world in both engines**. So swapping `require-corp` for `credentialless` costs the
SAB *nothing*: the kernel is unaffected either way. It buys a Chrome-only web view and buys nothing
at all for a relay, which does not need it. **The header is not the obstacle for connectivity; the
absence of a socket API is.** Changing it would be a change made for the iframe route alone, and 11
already found that route single-engine.

**Two transports worth naming only to rule out.** **WebRTC** data channels are peer-to-peer and need
signalling plus STUN/TURN; they reach another WebRTC peer, never an arbitrary TCP service. (Puter
ships a `Peer` module with TURN tests beside its networking one, consistent with this.)
**WebTransport** needs an HTTP/3 server that speaks it. Both are relays wearing different hats.

## 8. The four options, priced, not chosen

This is an architectural decision and it is the owner's. Each line is the trade-off, once.

**(a) No network — where we are.** *Costs nothing and forecloses nothing; what stays impossible is
everything a reader would call "the internet".* Concretely unreachable: a web browser worth the
name, a package manager that fetches, a clock that syncs, a map with tiles, email, any chat, `curl`,
`git clone`, and `ssh`. What stays *reachable* is larger than it sounds — every program in
`/usr/bin`, the whole filesystem, and (per 11, available today in both engines with no header
change) a web view over documents this system serves.

**(b) Same-origin rewriting proxy.** *Buys a browser that genuinely browses, in both engines, with no
ABI for sockets — and pays by collapsing every site a reader visits into one origin's cookie jar and
one security context.* Server-side: a Bare or Wisp backend, and the rewriter. Needs the biggest new
server of the four and the rewriter is the part that never finishes — Ultraviolet is unmaintained
and its successor calls itself experimental. **Directly contradicts the project's direction:** a
rewriting proxy exists to defeat origin isolation, which is the thing M6 is hardening.

**(c) WebSocket-to-TCP relay (Wisp).** *Buys real sockets, a real `sock_*` syscall family, and a
clean capability story corroborated by wasi-sockets — and pays with a server to run, operate and
defend.* Browser side is small and the ABI is the easy part. The hard parts are not technical:
a public relay is an open proxy and will be abused, which is precisely why Puter built
`/wisp/relay-token/create` behind a login. **Three sub-shapes, and they are not equally expensive:**
a relay the project runs (a service, forever); a relay the *reader* runs on loopback (no operating
burden, no abuse surface, and an honest `localhost` dependency — the same bargain `scripts/serve.py`
already is); or the WebVM answer, where the reader supplies a Tailscale exit node and the project
runs nothing. **The reader-run relay is the only one that does not make this project a service
operator.**

**(d) Offline-only "browser".** *Buys a document viewer in both engines today at near-zero cost, and
pays by not being a browser — it renders what this system already serves and nothing remote.*
11 measured it green under the shipped headers; §Still open in 11 lists the real work (a fourth
content mode, teardown, focus), none of it networking.

## 9. What I would recommend, and what must be measured first

**Recommend (d) now and (c)-as-a-reader-run-relay as the milestone after, and do not build (b).**

One line each:

- **(d) first** — it is the only option already measured green in both engines under the headers
  that ship, and it closes the owner's actual phrasing: the browser need not be built from base
  principles because for local documents the engine is already there.
- **(c) next, reader-run** — it is the only option that yields real sockets, its ABI is independently
  corroborated by wasi-sockets' capability model and its wire format already exists in Wisp; bound to
  a relay the reader starts, it adds no service for this project to operate and no egress to defend.
- **(b) not at all** — a rewriting proxy buys browsing by dissolving origin separation, which is the
  one property M6 is built to tighten; adopting it would make the system's security story
  incoherent for a feature (d) mostly covers.
- **(a) remains correct until (d) lands**, and it is not a failure state — it is the honest position
  while the measurement in this section is outstanding.

**The probe that must run before any ABI is designed**, in 11's shape — both engines, hermetic, a
declared negative control, and no source file touched first:

1. **Does a `WebSocket` open and carry bytes from a page under `COOP: same-origin` +
   `COEP: require-corp`, in Chrome AND Firefox?** §7's "expected yes" is a reading of Fetch §3.7 and
   nothing more. This is the single question the whole of (c) rests on, and it is cheap.
2. **Does it open from inside the kernel's dedicated Worker, which is where it would actually
   live?** A page-side result does not transfer; constraint 15 says the process holds only integers,
   so the socket must be kernel-held, and the kernel is a Worker.
3. **Does `crossOriginIsolated` stay true, and does the SAB still construct, with a WebSocket open?**
   11 asked this of every iframe world and it is the question that would end the design.
4. **Does a cross-origin `fetch` to a CORS-cooperating origin succeed under `require-corp`?** This
   prices option (c)'s cheaper sibling — an HTTP-only `sock`-less client — and tests the second half
   of the same spec reading.
5. **Negative control:** the same five clauses against a relay that is not running, and against
   `scripts/serve.py --no-isolation`. A WebSocket clause that passes with no relay on the far end is
   asserting over a constant, which `CLAUDE.md` records as the failure `--prove-failure` cannot
   catch.

**And one thing to note before the probe is written: `scripts/serve.py` cannot be the relay.** It is
stdlib-only Python whose whole job is COOP/COEP, and RFC 6455 framing plus a TCP bridge is a second
program. A relay is a new server-side component under any of these options, which is the decision
in §8 and not a detail of it.

## 10. What this file could not source

- **Whether `wasi:sockets` is included in the WASI 0.2 / Preview 2 release.** Phase 3 and the
  archive-into-`WebAssembly/WASI` are sourced; the release membership is not. Labelled in §4.
- **Ultraviolet's and Scramjet's exact URL encoding.** The service-worker interception is sourced
  from both READMEs; how the target URL is encoded on the proxy origin is not. Labelled in §5.
- **Chrome's shipping status for Direct Sockets.** `chromestatus.com` returned a page with no
  feature body to the fetch tool, so no shipping claim is made. The `IsolatedContext` IDL attribute
  and the explainer's Isolated-Web-Apps-only intent are sourced from the spec and explainer, and
  they are what §1 rests on — the restriction, not the ship date.
- **Whether `puter.net.fetch` is server-proxied.** Its doc page claims freedom from CORS and says
  nothing about mechanism. `puter.net.Socket`'s Wisp relay *is* sourced from the code; the `fetch`
  one is inferred from sitting in the same module directory and is not claimed.
- **Nothing in this file is measured.** It is desk research, and §9 is the measurement it owes.
