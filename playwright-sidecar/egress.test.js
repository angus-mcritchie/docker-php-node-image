const { describe, expect, test, afterEach } = require('bun:test');
const http = require('http');
const net = require('net');
const { createEgressProxy, isBlockedAddress, resolvePublic, byTurns } = require('./egress');

const cleanups = [];
afterEach(async () => {
    while (cleanups.length > 0) { await cleanups.pop()(); }
});

/** A plain HTTP origin on loopback that says which path it was asked for. */
async function origin() {
    const server = http.createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(`origin saw ${req.method} ${req.url} host=${req.headers.host}`);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    cleanups.push(() => new Promise((resolve) => server.close(resolve)));
    return server.address().port;
}

async function proxy(options = {}) {
    const egress = createEgressProxy(options);
    const port = await egress.listen();
    cleanups.push(() => egress.close());
    return port;
}

/** Send raw bytes to the proxy and collect everything it answers until it closes or `until` is seen. */
function talk(port, bytes, until = null) {
    return new Promise((resolve, reject) => {
        const socket = net.connect(port, '127.0.0.1');
        let answer = '';
        const done = () => { socket.destroy(); resolve(answer); };
        socket.setTimeout(5000, () => reject(new Error(`no answer from the proxy; got: ${answer}`)));
        socket.on('connect', () => socket.write(bytes));
        socket.on('data', (chunk) => {
            answer += chunk.toString('latin1');
            if (until !== null && answer.includes(until)) { done(); }
        });
        socket.on('close', done);
        socket.on('error', reject);
    });
}

describe('which addresses the browser may reach', () => {
    test.each([
        ['127.0.0.1'], ['127.9.9.9'], ['0.0.0.0'], ['10.0.0.5'], ['172.16.0.1'], ['172.31.255.254'], ['192.168.1.1'],
        ['169.254.169.254'], ['169.254.170.2'], ['100.64.0.1'], ['100.127.255.254'], ['198.18.0.1'], ['192.0.0.8'],
        ['224.0.0.1'], ['255.255.255.255'],
        ['192.88.99.2'], ['192.88.99.1'], ['192.0.2.1'], ['198.51.100.7'], ['203.0.113.9'], ['198.19.255.255'], ['240.0.0.1'],
        ['::'], ['::1'], ['[::1]'], ['::ffff:127.0.0.1'], ['::ffff:10.1.2.3'], ['::ffff:a9fe:a9fe'], ['::127.0.0.1'],
        ['64:ff9b::a9fe:a9fe'], ['2002:7f00:1::1'], ['2002:a00:1::'], ['2002:808:808::1'], ['fc00::1'], ['fd00:ec2::254'],
        ['fe80::1'], ['fe80::1%eth0'], ['fec0::1'], ['ff02::1'], ['2001:db8::1'], ['2001::1'], ['2001:10::1'], ['2001:20::1'],
        // All of 2001::/23 is set aside for protocols; benchmarking (2001:2::/48) was let through (Codex, round 2).
        ['2001:2::1'], ['2001:1::1'], ['2001:3::1'], ['2001:4:112::1'], ['2001:1ff:ffff::1'],
        // Reserved ranges nobody thought to list: only 2000::/3 is public (Codex, round 1).
        ['100::1'], ['100:0:0:1::1'], ['64:ff9b:1::1'], ['::8.8.8.8'], ['::2'], ['1::1'], ['4000::1'], ['3fff::1'], ['e000::1'],
        // Not an address at all, or not written as one: refused rather than guessed at.
        ['localhost'], ['example.com'], ['2130706433'], ['0x7f.0.0.1'], ['127.1'], ['017700000001'], ['1.2.3'], ['1.2.3.4.5'],
        ['256.1.1.1'], [':::1'], ['1::2::3'], [''],
    ])('refuses %s', (address) => {
        expect(isBlockedAddress(address)).toBe(true);
    });

    test.each([
        ['1.1.1.1'], ['8.8.8.8'], ['93.184.216.34'], ['172.15.255.255'], ['172.32.0.1'], ['100.63.255.255'], ['100.128.0.1'],
        ['169.253.1.1'], ['192.167.1.1'], ['198.17.1.1'], ['223.255.255.254'], ['192.88.98.1'], ['192.88.100.1'], ['198.20.0.1'],
        ['2606:4700:4700::1111'], ['[2606:4700:4700::1111]'], ['2a00:1450:4001:81b::200e'], ['::ffff:8.8.8.8'],
        ['64:ff9b::808:808'], ['2001:4860:4860::8888'], ['2001:200::1'], ['2400:cb00::1'], ['3fff:1000::1'],
    ])('allows %s', (address) => {
        expect(isBlockedAddress(address)).toBe(false);
    });
});

describe('resolving a host', () => {
    const answers = (...list) => async () => list.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));

    test('a public name resolves to all its addresses, in the resolver\'s order', async () => {
        expect(await resolvePublic('shop.example', { lookup: answers('93.184.216.34', '2606:4700:4700::1111') }))
            .toEqual({
                address: '93.184.216.34',
                family: 4,
                addresses: [{ address: '93.184.216.34', family: 4 }, { address: '2606:4700:4700::1111', family: 6 }],
            });
    });

    test('a name with any private answer is refused, whichever comes first', async () => {
        expect((await resolvePublic('rebind.example', { lookup: answers('93.184.216.34', '10.0.0.5') })).blocked).toContain('10.0.0.5');
        expect((await resolvePublic('rebind.example', { lookup: answers('169.254.169.254', '93.184.216.34') })).blocked).toContain('169.254.169.254');
    });

    test('an address literal is judged without a lookup', async () => {
        const never = async () => { throw new Error('looked up'); };
        expect((await resolvePublic('127.0.0.1', { lookup: never })).blocked).toContain('127.0.0.1');
        expect((await resolvePublic('[::1]', { lookup: never })).blocked).toContain('::1');
        expect(await resolvePublic('8.8.8.8', { lookup: never })).toMatchObject({ address: '8.8.8.8', family: 4 });
    });

    test('a name that does not resolve, or resolves to nothing, is refused', async () => {
        expect((await resolvePublic('nope.example', { lookup: async () => { throw new Error('ENOTFOUND'); } })).blocked).toContain('cannot resolve');
        expect((await resolvePublic('empty.example', { lookup: async () => [] })).blocked).toContain('cannot resolve');
        expect((await resolvePublic('', {})).blocked).toBe('no host');
    });

    test('localhost and the metadata name are refused by the real resolver', async () => {
        expect((await resolvePublic('localhost')).blocked).toBeDefined();
    });
});

describe('the proxy', () => {
    test('refuses a tunnel to loopback, by address and by name', async () => {
        const port = await proxy();
        const target = await origin();

        for (const host of [`127.0.0.1:${target}`, `localhost:${target}`, `[::1]:${target}`, '169.254.169.254:80', '10.0.0.1:443']) {
            const answer = await talk(port, `CONNECT ${host} HTTP/1.1\r\nHost: ${host}\r\n\r\n`);
            expect(answer.startsWith('HTTP/1.1 403 Forbidden')).toBe(true);
            expect(answer).toContain('sidecar egress refused');
        }
    });

    test('refuses a plain http request to a private address, and the origin never hears of it', async () => {
        let heard = 0;
        const server = http.createServer((req, res) => { heard += 1; res.end('secret'); });
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        cleanups.push(() => new Promise((resolve) => server.close(resolve)));
        const port = await proxy();

        const answer = await talk(port, `GET http://127.0.0.1:${server.address().port}/latest/meta-data/ HTTP/1.1\r\nHost: x\r\n\r\n`);

        expect(answer.startsWith('HTTP/1.1 403 Forbidden')).toBe(true);
        expect(answer).not.toContain('secret');
        expect(heard).toBe(0);
    });

    test('refuses a name that resolves to a private address, and logs it', async () => {
        const logged = [];
        const port = await proxy({ lookup: async () => [{ address: '10.20.30.40', family: 4 }], log: (entry) => logged.push(entry) });

        const answer = await talk(port, 'CONNECT internal.example:443 HTTP/1.1\r\n\r\n');

        expect(answer.startsWith('HTTP/1.1 403 Forbidden')).toBe(true);
        expect(logged).toEqual([{ level: 'warn', msg: 'egress refused', host: 'internal.example', port: 443, reason: 'internal.example is not a public address (10.20.30.40)' }]);
    });

    test('carries a tunnel to an allowed host, connecting to the address it checked', async () => {
        const target = await origin();
        // Stands in for a public site: the name resolves to the test origin and is let through.
        const port = await proxy({ lookup: async () => [{ address: '127.0.0.1', family: 4 }], isBlocked: () => false });

        const answer = await talk(
            port,
            `CONNECT shop.example:${target} HTTP/1.1\r\n\r\nGET /catalogue HTTP/1.1\r\nHost: shop.example\r\nConnection: close\r\n\r\n`,
            'origin saw',
        );

        expect(answer.startsWith('HTTP/1.1 200 Connection Established')).toBe(true);
        expect(answer).toContain('origin saw GET /catalogue host=shop.example');
    });

    test('forwards a plain http request to an allowed host with the path only', async () => {
        const target = await origin();
        const port = await proxy({ lookup: async () => [{ address: '127.0.0.1', family: 4 }], isBlocked: () => false });

        const answer = await talk(port, `GET http://shop.example:${target}/a/b?c=1 HTTP/1.1\r\nHost: shop.example:${target}\r\nProxy-Connection: keep-alive\r\n\r\n`);

        expect(answer).toContain('200 OK');
        expect(answer).toContain(`origin saw GET /a/b?c=1 host=shop.example:${target}`);
    });

    test('goes on to the next address when the first does not answer', async () => {
        const target = await origin();
        // 127.0.0.3 has nothing listening on that port; a browser would have tried the next address too.
        const port = await proxy({
            lookup: async () => [{ address: '127.0.0.3', family: 4 }, { address: '127.0.0.1', family: 4 }],
            isBlocked: () => false,
        });

        const answer = await talk(port, `GET http://shop.example:${target}/after-failover HTTP/1.1\r\nHost: shop.example\r\n\r\n`);

        expect(answer).toContain('origin saw GET /after-failover');
    });

    test('does not wait out an address that never answers before trying the next', async () => {
        const target = await origin();
        const silent = [];
        const port = await proxy({
            lookup: async () => [
                { address: '2001:4860:4860::1', family: 6 }, { address: '2001:4860:4860::2', family: 6 },
                { address: '2001:4860:4860::3', family: 6 }, { address: '2001:4860:4860::4', family: 6 },
                // Given as the same family as the rest, so that it comes last and not second (the families take turns).
                { address: '127.0.0.1', family: 6 },
            ],
            isBlocked: () => false,
            // The first four take the connection attempt and say nothing, as a route that drops packets does.
            connect: (to) => {
                if (to.host !== '127.0.0.1') {
                    const socket = new net.Socket();
                    silent.push(socket);
                    return socket;
                }
                return net.connect({ host: to.host, port: to.port });
            },
        });

        const startedAt = Date.now();
        const answer = await talk(port, `GET http://shop.example:${target}/after-silence HTTP/1.1\r\nHost: shop.example\r\n\r\n`);

        expect(answer).toContain('origin saw GET /after-silence');
        // Four silent addresses at 8 s each would be 32 s, past a page's 25 s; staggered, about a second.
        expect(Date.now() - startedAt).toBeLessThan(4000);
        expect(silent.length).toBe(4);
        expect(silent.every((socket) => socket.destroyed)).toBe(true);
    }, 15000);

    test('stops trying addresses when the client goes away', async () => {
        const silent = [];
        const many = Array.from({ length: 40 }, (_, i) => ({ address: `2001:4860:4860::${(i + 1).toString(16)}`, family: 6 }));
        const port = await proxy({
            lookup: async () => many,
            isBlocked: () => false,
            connect: () => { const socket = new net.Socket(); silent.push(socket); return socket; },
        });

        const client = net.connect(port, '127.0.0.1');
        await new Promise((resolve) => client.on('connect', resolve));
        client.write('CONNECT shop.example:443 HTTP/1.1\r\n\r\n');
        await new Promise((resolve) => setTimeout(resolve, 400));
        const startedBeforeHangUp = silent.length;
        client.destroy();
        await new Promise((resolve) => setTimeout(resolve, 900));

        // One or two had been started; hanging up dropped them and started no more.
        expect(startedBeforeHangUp).toBeGreaterThanOrEqual(1);
        expect(silent.length).toBeLessThanOrEqual(startedBeforeHangUp + 1);
        expect(silent.every((socket) => socket.destroyed)).toBe(true);
    }, 10000);

    test('reaches the one IPv4 address behind more IPv6 ones than it will try', async () => {
        const target = await origin();
        const silent = [];
        const port = await proxy({
            lookup: async () => [
                ...Array.from({ length: 12 }, (_, i) => ({ address: `2001:4860:4860::${(i + 1).toString(16)}`, family: 6 })),
                { address: '127.0.0.1', family: 4 },
            ],
            isBlocked: () => false,
            connect: (to) => {
                if (to.family === 6) { const socket = new net.Socket(); silent.push(socket); return socket; }
                return net.connect(to);
            },
        });

        const answer = await talk(port, `GET http://shop.example:${target}/v4-behind-v6 HTTP/1.1\r\nHost: shop.example\r\n\r\n`);

        expect(answer).toContain('origin saw GET /v4-behind-v6');
        expect(silent.length).toBe(1);
    }, 10000);

    test('the two address families take turns, the resolver\'s first choice first', () => {
        const v6 = (n) => ({ address: `2001:4860::${n}`, family: 6 });
        const v4 = (n) => ({ address: `93.184.216.${n}`, family: 4 });

        expect(byTurns([v6(1), v6(2), v6(3), v4(1)])).toEqual([v6(1), v4(1), v6(2), v6(3)]);
        expect(byTurns([v4(1), v4(2), v6(1), v6(2)])).toEqual([v4(1), v6(1), v4(2), v6(2)]);
        expect(byTurns([v4(1), v4(2)])).toEqual([v4(1), v4(2)]);
        expect(byTurns([])).toEqual([]);
    });

    test('tries no more than eight of a host\'s addresses', async () => {
        const silent = [];
        const many = Array.from({ length: 40 }, (_, i) => ({ address: `2001:4860:4860::${(i + 1).toString(16)}`, family: 6 }));
        const port = await proxy({
            lookup: async () => many,
            isBlocked: () => false,
            connectTimeoutMs: 300,
            connect: () => { const socket = new net.Socket(); silent.push(socket); return socket; },
        });

        const answer = await talk(port, 'CONNECT shop.example:443 HTTP/1.1\r\n\r\n');

        expect(answer.startsWith('HTTP/1.1 502 Bad Gateway')).toBe(true);
        expect(silent.length).toBe(8);
        expect(silent.every((socket) => socket.destroyed)).toBe(true);
    }, 15000);

    test('delivers the whole of a large answer to a slow reader after the origin has closed', async () => {
        const size = 8 * 1024 * 1024;
        const big = http.createServer((req, res) => {
            res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': size, Connection: 'close' });
            res.end(Buffer.alloc(size, 0x61));
        });
        await new Promise((resolve) => big.listen(0, '127.0.0.1', resolve));
        cleanups.push(() => new Promise((resolve) => big.close(resolve)));
        const port = await proxy({ lookup: async () => [{ address: '127.0.0.1', family: 4 }], isBlocked: () => false });

        const received = await new Promise((resolve, reject) => {
            const socket = net.connect(port, '127.0.0.1');
            let bytes = 0;
            socket.setTimeout(20000, () => reject(new Error(`stalled at ${bytes} bytes`)));
            socket.on('connect', () => socket.write(`GET http://big.example:${big.address().port}/ HTTP/1.1\r\nHost: big.example\r\n\r\n`));
            socket.on('data', (chunk) => {
                bytes += chunk.length;
                // Reads in bursts, so the proxy is left holding data when the origin hangs up.
                socket.pause();
                setTimeout(() => socket.resume(), 2);
            });
            socket.on('close', () => resolve(bytes));
            socket.on('error', reject);
        });

        expect(received).toBeGreaterThanOrEqual(size);
    }, 30000);

    test('answers 502 when the allowed host is not listening', async () => {
        const dead = await origin();
        await cleanups.pop()();
        const port = await proxy({ lookup: async () => [{ address: '127.0.0.1', family: 4 }], isBlocked: () => false });

        const answer = await talk(port, `CONNECT shop.example:${dead} HTTP/1.1\r\n\r\n`);

        expect(answer.startsWith('HTTP/1.1 502 Bad Gateway')).toBe(true);
    });

    test('refuses what is not a proxy request', async () => {
        const port = await proxy();

        expect((await talk(port, 'GET /health HTTP/1.1\r\nHost: x\r\n\r\n')).startsWith('HTTP/1.1 400')).toBe(true);
        expect((await talk(port, 'GET ftp://example.com/ HTTP/1.1\r\n\r\n')).startsWith('HTTP/1.1 400')).toBe(true);
        expect((await talk(port, 'CONNECT nonsense HTTP/9\r\n\r\n')).startsWith('HTTP/1.1 400')).toBe(true);
        expect((await talk(port, 'CONNECT host:99999 HTTP/1.1\r\n\r\n')).startsWith('HTTP/1.1 400')).toBe(true);
    });

    test('listens on loopback only', async () => {
        const egress = createEgressProxy();
        await egress.listen();
        cleanups.push(() => egress.close());

        expect(egress.server.address().address).toBe('127.0.0.1');
    });
});
