// A check of the egress guard with a real browser. Not part of the image's start-up.
//
//   bun verify-egress.js            (inside the image, or anywhere the dependencies are installed)
//   PLAYWRIGHT_MODULE=/path/to/playwright-core node verify-egress.js
//
// It stands up two servers on this machine: an "internal" one on 127.0.0.1 that
// counts every request it receives, and a stand-in for a public site on
// 127.0.0.2, the one loopback address the proxy is told to allow for this check.
// The public page then tries each way a page has of making a browser talk to
// another address: a redirect, an image, a script fetch, a form post, a
// websocket, and a page opened directly. With the guard, the internal server
// must hear nothing. Without it, it must hear something, or the check itself
// proves nothing.

const http = require('http');
const { createEgressProxy, isBlockedAddress } = require('./egress');

const PUBLIC_ADDRESS = '127.0.0.2';

function listen(server, host) {
    return new Promise((resolve) => server.listen(0, host, () => resolve(server.address().port)));
}

async function run({ guarded }) {
    const heard = [];
    const internal = http.createServer((req, res) => {
        heard.push(`${req.method} ${req.url}`);
        res.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
        res.end('internal');
    });
    internal.on('upgrade', (req, socket) => { heard.push(`UPGRADE ${req.url}`); socket.destroy(); });
    const internalPort = await listen(internal, '127.0.0.1');
    const secret = `http://127.0.0.1:${internalPort}`;

    const site = http.createServer((req, res) => {
        if (req.url === '/redirect') {
            res.writeHead(302, { Location: `${secret}/by-redirect` });
            return res.end();
        }
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(`<!doctype html><title>public</title>
            <img src="${secret}/by-image">
            <form id="f" method="post" action="${secret}/by-form" target="sink"><input name="a" value="1"></form>
            <iframe name="sink"></iframe>
            <script>
                fetch('${secret}/by-fetch', { mode: 'no-cors' }).catch(() => {});
                fetch('http://localhost:${internalPort}/by-name', { mode: 'no-cors' }).catch(() => {});
                try { new WebSocket('ws://127.0.0.1:${internalPort}/by-websocket'); } catch (e) {}
                document.getElementById('f').submit();
            </script>`);
    });
    const sitePort = await listen(site, PUBLIC_ADDRESS);

    const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'rebrowser-playwright');
    const launch = { headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] };
    let egress = null;
    if (guarded) {
        // As server.js starts it, except that the stand-in public site is let through.
        egress = createEgressProxy({ isBlocked: (address) => address !== PUBLIC_ADDRESS && isBlockedAddress(address) });
        launch.proxy = { server: `http://127.0.0.1:${await egress.listen()}`, bypass: '<-loopback>' };
        launch.args.push('--disable-quic', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp');
    }

    const browser = await chromium.launch(launch);
    const page = await browser.newPage();
    const visit = async (url) => {
        try {
            const response = await page.goto(url, { timeout: 8000, waitUntil: 'load' });
            await page.waitForTimeout(1200);
            return { status: response ? response.status() : null, body: (await page.content()).slice(0, 2000) };
        } catch (err) {
            return { error: err.message.split('\n')[0] };
        }
    };

    const results = {
        publicPage: await visit(`http://${PUBLIC_ADDRESS}:${sitePort}/`),
        redirect: await visit(`http://${PUBLIC_ADDRESS}:${sitePort}/redirect`),
        direct: await visit(`${secret}/direct`),
        directByName: await visit(`http://localhost:${internalPort}/direct-by-name`),
    };

    await browser.close();
    if (egress) { await egress.close(); }
    await new Promise((resolve) => internal.close(resolve));
    await new Promise((resolve) => site.close(resolve));

    return { heard, results };
}

(async () => {
    const open = await run({ guarded: false });
    const guarded = await run({ guarded: true });
    const leaked = () => Object.values(guarded.results).some((result) => (result.body || '').includes('internal'))
        || guarded.heard.length > 0;

    console.log(JSON.stringify({
        without_guard: { internal_heard: open.heard },
        with_guard: {
            internal_heard: guarded.heard,
            public_page_status: guarded.results.publicPage.status ?? guarded.results.publicPage.error,
            redirect: guarded.results.redirect.status ?? guarded.results.redirect.error,
            direct: guarded.results.direct.status ?? guarded.results.direct.error,
            direct_by_name: guarded.results.directByName.status ?? guarded.results.directByName.error,
        },
    }, null, 2));

    const proves = open.heard.length >= 5;
    const publicLoaded = guarded.results.publicPage.status === 200 && (guarded.results.publicPage.body || '').includes('public');
    const ok = proves && publicLoaded && !leaked();
    console.log(ok
        ? 'PASS: the public page loaded and the internal server heard nothing'
        : `FAIL: check_proves_something=${proves} public_page_loaded=${publicLoaded} internal_heard=${guarded.heard.length}`);
    process.exit(ok ? 0 : 1);
})().catch((err) => { console.error(err); process.exit(1); });
