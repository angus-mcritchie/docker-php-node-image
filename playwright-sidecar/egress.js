// Egress guard for the sidecar's browser.
//
// The browser fetches whatever a page tells it to: the address it was sent to,
// every redirect on the way, every script, image, form post and websocket the
// page then asks for. Any of those can point at an address only this host can
// reach: the app beside it, a database, the cloud metadata service
// (169.254.169.254). Refusing such an address when the caller names it is not
// enough, because the caller names only the first one.
//
// So Chromium is given one way out: a forward proxy on loopback, started here.
// For each connection the proxy resolves the name itself, refuses it unless
// every address it resolves to is a public one, and then connects to the
// address it checked (never the name again, so a name that answers "public"
// once and "private" the next time gains nothing). Redirects and sub-resources
// are new connections, so they are checked the same way with no code of their
// own.
//
// What a proxy does not carry is closed off where the browser is launched
// (server.js): QUIC, and WebRTC's direct UDP.

const net = require('net');
const dns = require('dns');

const HEADER_LIMIT = 64 * 1024;
// What a client may send ahead while its destination is still being checked and connected to.
const PENDING_LIMIT = 1024 * 1024;
const HEADER_TIMEOUT_MS = 15_000;
// How long one address is given to accept a connection.
const CONNECT_TIMEOUT_MS = 8_000;
// How long after starting on one address the next is started as well, as browsers do: a host
// with dead addresses ahead of a live one costs this much each, not a full timeout each.
const CONNECT_STAGGER_MS = 250;
// How many of a host's addresses are tried. A name can answer with a hundred.
const CONNECT_MAX_ADDRESSES = 8;
// How long a client is given to hang up after its origin has, before the proxy does it for it.
const LINGER_MS = 10_000;

/** "a.b.c.d" as four numbers, or null. Strict: no octal, hex or short forms. */
function parseIPv4(text) {
    const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
    if (!match) { return null; }
    const parts = match.slice(1).map(Number);
    return parts.every((part) => part <= 255) ? parts : null;
}

/** An IPv6 address as eight 16-bit numbers, or null. Handles "::" and a trailing dotted IPv4. */
function parseIPv6(text) {
    let address = text.split('%')[0];
    const lastColon = address.lastIndexOf(':');
    const tail = address.slice(lastColon + 1);
    if (tail.includes('.')) {
        const v4 = parseIPv4(tail);
        if (!v4) { return null; }
        address = `${address.slice(0, lastColon + 1)}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
    }
    const halves = address.split('::');
    if (halves.length > 2) { return null; }
    const head = halves[0] === '' ? [] : halves[0].split(':');
    const rest = halves.length === 2 && halves[1] !== '' ? halves[1].split(':') : [];
    const missing = 8 - head.length - rest.length;
    if (halves.length === 1 ? missing !== 0 : missing < 1) { return null; }
    const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...rest];
    if (!groups.every((group) => /^[0-9a-fA-F]{1,4}$/.test(group))) { return null; }
    return groups.map((group) => parseInt(group, 16));
}

// Every entry of IANA's IPv4 special-purpose registry that is not marked globally reachable.
function isBlockedIPv4([a, b, c]) {
    return a === 0                                      // "this network"
        || a === 10                                     // private
        || (a === 100 && b >= 64 && b <= 127)           // carrier-grade NAT, used inside clouds
        || a === 127                                    // loopback
        || (a === 169 && b === 254)                     // link-local, the metadata service
        || (a === 172 && b >= 16 && b <= 31)            // private
        || (a === 192 && b === 0 && c === 0)            // IETF protocol assignments
        || (a === 192 && b === 0 && c === 2)            // documentation
        || (a === 192 && b === 88 && c === 99)          // 6to4 relay anycast, deprecated; 192.88.99.2 is not globally reachable
        || (a === 192 && b === 168)                     // private
        || (a === 198 && (b === 18 || b === 19))        // benchmarking
        || (a === 198 && b === 51 && c === 100)         // documentation
        || (a === 203 && b === 0 && c === 113)          // documentation
        || a >= 224;                                    // multicast, reserved, broadcast
}

function isBlockedIPv6(groups) {
    const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;
    const embedded = [g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff];

    // An IPv4 address carried in an IPv6 one, in the two forms still in use, is judged as that IPv4 address.
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
        return isBlockedIPv4(embedded);                 // ::ffff:a.b.c.d, IPv4-mapped
    }
    if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
        return isBlockedIPv4(embedded);                 // 64:ff9b::/96, NAT64
    }

    // Otherwise the list is of what is allowed, not of what is refused: public IPv6 is 2000::/3
    // and nothing else. A list of refusals let 100::/64 (discard-only) through; whatever range is
    // reserved next would have gone the same way.
    if ((g0 & 0xe000) !== 0x2000) { return true; }      // ::, ::1, ::a.b.c.d, fc00::/7, fe80::/10, ff00::/8, 100::/64, ...

    return (g0 === 0x2001 && g1 < 0x0200)               // 2001::/23, set aside for protocols: Teredo, benchmarking (2001:2::/48), ORCHID, the lot
        || (g0 === 0x2001 && g1 === 0x0db8)             // 2001:db8::/32 documentation
        || g0 === 0x2002                                // 2002::/16 6to4: deprecated, and it carries an IPv4 address of someone's choosing
        || (g0 === 0x3fff && (g1 & 0xf000) === 0);      // 3fff::/20 documentation
}

/**
 * Whether the browser may not connect to this address. Anything that is not
 * plainly a public address is refused, text that is not an address included.
 */
function isBlockedAddress(address) {
    const text = String(address).replace(/^\[|\]$/g, '');
    const v4 = parseIPv4(text);
    if (v4) { return isBlockedIPv4(v4); }
    const v6 = text.includes(':') ? parseIPv6(text) : null;
    return v6 ? isBlockedIPv6(v6) : true;
}

/**
 * The address to connect to for a host, or a refusal.
 *
 * Every address the name resolves to has to be public: a name with one public
 * and one private answer is refused, not tried until the private one comes up.
 *
 * @returns {Promise<{address: string, family: number, addresses: Array<{address: string, family: number}>} | {blocked: string}>}
 */
async function resolvePublic(host, { lookup = dns.promises.lookup, isBlocked = isBlockedAddress } = {}) {
    const name = String(host).replace(/^\[|\]$/g, '').replace(/\.$/, '');
    if (name === '') { return { blocked: 'no host' }; }

    let answers;
    if (net.isIP(name)) {
        answers = [{ address: name, family: net.isIP(name) }];
    } else {
        try {
            answers = await lookup(name, { all: true, verbatim: true });
        } catch (err) {
            return { blocked: `cannot resolve ${name}` };
        }
    }
    if (!Array.isArray(answers) || answers.length === 0) { return { blocked: `cannot resolve ${name}` }; }

    const refused = answers.find((answer) => isBlocked(answer.address));
    if (refused) { return { blocked: `${name} is not a public address (${refused.address})` }; }

    // All of them, in the resolver's order: the first may be unreachable from here (an IPv6
    // answer on a host with no IPv6 route), and a browser would have gone on to the next.
    const addresses = answers.map((answer) => ({ address: answer.address, family: answer.family }));

    return { address: addresses[0].address, family: addresses[0].family, addresses };
}

/**
 * The addresses with the two families taking turns, each family in the resolver's order and the
 * resolver's first choice first. A name with many IPv6 answers ahead of its IPv4 one then gets
 * its IPv4 address tried second, not after the cap on attempts has been used up.
 */
function byTurns(addresses) {
    if (addresses.length === 0) { return []; }
    const first = addresses.filter((entry) => entry.family === addresses[0].family);
    const other = addresses.filter((entry) => entry.family !== addresses[0].family);
    const turns = [];
    for (let i = 0; i < Math.max(first.length, other.length); i++) {
        if (i < first.length) { turns.push(first[i]); }
        if (i < other.length) { turns.push(other[i]); }
    }
    return turns;
}

/** "host:port" or "[v6]:port" for a CONNECT line. */
function splitHostPort(target, defaultPort) {
    const match = /^\[([^\]]+)\](?::(\d{1,5}))?$/.exec(target) || /^([^:]+)(?::(\d{1,5}))?$/.exec(target);
    if (!match) { return null; }
    const port = match[2] === undefined ? defaultPort : Number(match[2]);
    return port >= 1 && port <= 65535 ? { host: match[1], port } : null;
}

function refuse(socket, status, reason) {
    const body = `${reason}\n`;
    // Closed outright once the answer is written, whatever the other side does next.
    socket.end(
        `HTTP/1.1 ${status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\n`
        + 'X-Sidecar-Egress: refused\r\nConnection: close\r\n\r\n' + body,
        () => socket.destroy(),
    );
}

/**
 * The forward proxy Chromium is pointed at. Listens on loopback only.
 *
 * @param {{lookup?: Function, isBlocked?: Function, connect?: Function, connectTimeoutMs?: number, log?: Function}} options
 *   `lookup`, `isBlocked`, `connect` and `connectTimeoutMs` are replaceable so the
 *   tests can stand in for DNS, reach a server on loopback and play an address
 *   that never answers; nothing else should pass them.
 */
function createEgressProxy(options = {}) {
    const log = options.log || (() => {});

    const server = net.createServer((client) => {
        let head = Buffer.alloc(0);
        const timer = setTimeout(() => client.destroy(), HEADER_TIMEOUT_MS);
        client.on('error', () => {});

        const onData = (chunk) => {
            head = Buffer.concat([head, chunk]);
            const end = head.indexOf('\r\n\r\n');
            if (end === -1) {
                if (head.length > HEADER_LIMIT) { clearTimeout(timer); refuse(client, '431 Request Header Fields Too Large', 'request head too large'); }
                return;
            }
            clearTimeout(timer);
            client.removeListener('data', onData);
            // The client is kept reading while its request is judged and connected: a socket that is
            // not being read never notices the other side hanging up, and the attempts would carry
            // on for nobody. What it sends meanwhile is held, up to a limit, and passed on after.
            const pending = [head.subarray(end + 4)];
            let held = pending[0].length;
            const hold = (more) => {
                pending.push(more);
                held += more.length;
                if (held > PENDING_LIMIT) { client.destroy(); }
            };
            client.on('data', hold);
            handle(client, head.subarray(0, end).toString('latin1'), pending, hold).catch(() => client.destroy());
        };
        client.on('data', onData);
    });

    async function handle(client, headText, pending, hold) {
        const lines = headText.split('\r\n');
        const [method, target, version] = lines[0].split(' ');
        if (!method || !target || !/^HTTP\/1\.[01]$/.test(version || '')) {
            return refuse(client, '400 Bad Request', 'not a proxy request');
        }

        let destination;
        let forward = null;

        if (method === 'CONNECT') {
            destination = splitHostPort(target, 443);
        } else {
            let url;
            try { url = new URL(target); } catch (_) { url = null; }
            // Only http reaches here in the clear; https, wss and the rest arrive as CONNECT.
            if (!url || url.protocol !== 'http:') {
                return refuse(client, '400 Bad Request', 'only http and CONNECT are proxied');
            }
            destination = { host: url.hostname, port: url.port === '' ? 80 : Number(url.port) };
            // The origin gets the path, not the full address, and is told to close: one request per
            // connection, so the next request (to whatever host) is checked on a connection of its own.
            const headers = lines.slice(1).filter((line) => !/^(proxy-connection|connection|proxy-authorization):/i.test(line));
            forward = `${method} ${url.pathname}${url.search} ${version}\r\n${headers.join('\r\n')}${headers.length ? '\r\n' : ''}Connection: close\r\n\r\n`;
        }
        if (!destination) { return refuse(client, '400 Bad Request', 'bad destination'); }

        const resolved = await resolvePublic(destination.host, options);
        if (resolved.blocked) {
            log({ level: 'warn', msg: 'egress refused', host: destination.host, port: destination.port, reason: resolved.blocked });
            return refuse(client, '403 Forbidden', `sidecar egress refused: ${resolved.blocked}`);
        }

        // To an address that was checked, never the name again. Each in turn until one answers.
        const upstream = await connectFirst(resolved.addresses, destination.port, client);
        if (client.destroyed) {
            if (upstream) { upstream.destroy(); }
            return;
        }
        if (upstream === null) {
            return refuse(client, '502 Bad Gateway', 'upstream connection failed');
        }

        upstream.on('error', () => client.destroy());
        // The origin closing ends the answer; it does not cut it short. What is still queued for
        // the client is written out first (pipe ends the client when the origin does).
        upstream.on('close', () => {
            if (!client.writableEnded) { client.end(); }
            setTimeout(() => client.destroy(), LINGER_MS).unref();
        });
        client.on('close', () => upstream.destroy());

        if (forward === null) {
            client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        } else {
            upstream.write(forward);
        }
        // In one go, with nothing awaited between: no byte arrives between the last one held and the pipe.
        client.removeListener('data', hold);
        for (const chunk of pending) {
            if (chunk.length > 0) { upstream.write(chunk); }
        }
        client.pipe(upstream);
        upstream.pipe(client);
        client.resume();
    }

    /**
     * A connected socket to whichever of the addresses accepts one first, or null when none does.
     * They are started in order, each a little after the one before unless that one has already
     * failed; the first to connect is kept and the rest are dropped. If the client goes away
     * while this is still trying, it stops: nothing more is started and what was started is dropped.
     */
    function connectFirst(allAddresses, port, client) {
        const connect = options.connect || net.connect;
        const timeoutMs = options.connectTimeoutMs || CONNECT_TIMEOUT_MS;
        const addresses = byTurns(allAddresses).slice(0, CONNECT_MAX_ADDRESSES);

        return new Promise((resolve) => {
            const sockets = [];
            let started = 0;
            let failed = 0;
            let done = false;
            let stagger = null;

            const abandon = () => finish(null);
            const finish = (winner) => {
                if (done) { return; }
                done = true;
                clearTimeout(stagger);
                client.removeListener('close', abandon);
                for (const socket of sockets) {
                    if (socket !== winner) { socket.destroy(); }
                }
                resolve(winner);
            };

            const startNext = () => {
                clearTimeout(stagger);
                if (done || started >= addresses.length) { return; }
                const { address, family } = addresses[started];
                started += 1;
                const socket = connect({ host: address, port, family });
                sockets.push(socket);
                let over = false;
                const fail = () => {
                    if (over) { return; }
                    over = true;
                    socket.destroy();
                    failed += 1;
                    if (failed === addresses.length) { finish(null); } else { startNext(); }
                };
                // Stays on for the socket's whole life: an error with nobody listening would end the process.
                socket.on('error', fail);
                socket.setTimeout(timeoutMs, fail);
                socket.once('connect', () => {
                    if (over || done) { socket.destroy(); return; }
                    over = true;
                    socket.setTimeout(0);
                    finish(socket);
                });
                if (started < addresses.length) { stagger = setTimeout(startNext, CONNECT_STAGGER_MS); }
            };

            if (client.destroyed) { return finish(null); }
            client.once('close', abandon);
            startNext();
        });
    }

    return {
        server,
        /** @returns {Promise<number>} the port it is listening on */
        listen: () => new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', () => resolve(server.address().port));
        }),
        close: () => new Promise((resolve) => server.close(() => resolve())),
    };
}

module.exports = { createEgressProxy, isBlockedAddress, resolvePublic, parseIPv4, parseIPv6, byTurns };
