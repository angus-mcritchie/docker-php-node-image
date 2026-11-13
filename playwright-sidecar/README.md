### Build for multiple architectures and push to registry
```bash
cd playwright-sidecar && docker buildx build --no-cache --platform linux/amd64,linux/arm64 -t goolaman/playwright-sidecar:0.2.0 --push .
```

### Where the browser may go

The browser reaches the network through a proxy started inside the sidecar (`egress.js`), on loopback. For every connection the proxy resolves the host itself and refuses it unless every address is a public one; it then connects to the address it checked. That covers the page asked for, each redirect, and everything the page loads or posts afterwards. Private, loopback, link-local (the cloud metadata service included), carrier-grade NAT and reserved ranges are refused, in IPv4 and IPv6. QUIC is off and WebRTC is kept behind the proxy, since neither would pass through it.

`/fetch` and `/session/:id/navigate` also refuse an address that is not `http` or `https` (or `about:blank`) before the browser is sent anywhere.

- `EGRESS_GUARD=off` turns the proxy off, for a developer pointing the sidecar at a fixture on their own machine. It logs a warning at start. Never in production.
- A refusal is logged as `{"level":"warn","msg":"egress refused","host":...,"port":...,"reason":...}`.
- This is one layer. Run the container on a network with no route to anything private as well (a security group, a network policy or the compose network it is on).

### Tests

```bash
cd playwright-sidecar && bun test          # address rules and the proxy, no browser needed
cd playwright-sidecar && bun verify-egress.js   # with a real browser: inside the image, or wherever the dependencies are installed
```

`verify-egress.js` runs the same page twice, without the guard and with it. An "internal" server on loopback counts what it hears while a page tries a redirect, an image, a fetch, a form post, a websocket and a direct visit. It must hear all of them without the guard and none with it.

### Tag history
- `0.2.0` — the browser's outbound connections go through an in-process proxy that refuses addresses that are not public; `http`/`https` only for the page asked for.
- `0.1.0` — initial build. Fastify + rebrowser-playwright 1.52.0 + stealth plugin. One-shot `/fetch` + persistent `/session/*` surface. Pool of N Chromium contexts, UA + viewport rotation, bearer-token auth.
