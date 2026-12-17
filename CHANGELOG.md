# Changelog

All notable changes to the images in this repo.

## `playwright-sidecar`

### 0.2.0 - unreleased

- The browser's outbound connections go through an in-process forward proxy (`egress.js`) that resolves each host itself, refuses any address that is not public (private, loopback, link-local, carrier-grade NAT, reserved; IPv4 and IPv6) and connects to the address it checked. Redirects and everything a page loads are covered, since each is a new connection
- QUIC is disabled and WebRTC is kept behind the proxy
- `/fetch` and `/session/:id/navigate` open `http` and `https` addresses only (and `about:blank`)
- `EGRESS_GUARD=off` turns the guard off for local development; it warns at start
- Tests: `bun test` (address rules and the proxy), `bun verify-egress.js` (with a real browser)

### 0.1.0 - 2026-05-25

- Initial release. Headless Chromium sidecar for the Launchpad source pipeline
- Fastify HTTP surface: one-shot `/fetch` and persistent `/session/*` for step-by-step AI driving
- `rebrowser-playwright` 1.52.0 + `puppeteer-extra-plugin-stealth` for Cloudflare/DataDome/PerimeterX evasion
- Pool of N (`POOL_SIZE`, default 3) Chromium contexts; UA + viewport + locale rotation per spin-up
- Bearer-token auth via `PLAYWRIGHT_AUTH_TOKEN`; idle session sweep at 30s, default 120s TTL
- Multi-arch: linux/amd64 + linux/arm64

## `serversideup-php-8.6-fpm-nginx`

## 1.1.0 - 2026-12-18

- Rebuild on serversideup v5.2.8 (base pinned to `8.6-fpm-nginx-v5.2.8`): PHP 8.6.0 → 8.6.1, php.net's 17 Dec 2026 security release (15 CVEs; CVE-2024-8928, aborted uploads leaving temp files, is the one that reaches the image as shipped)
- nginx 1.30.8 → 1.30.9 (v5.2.5's six medium CVEs, among them CVE-2026-141128); the brotli module is rebuilt against 1.30.9

## 1.0.0 - 2026-12-02

- First PHP 8.6 image: serversideup v5.2.2 (`8.6-fpm-nginx-v5.2.2`), PHP 8.6.0 (ZTS upstream), nginx 1.30.8; brotli module built against 1.30.8
- Same extensions and tools as `serversideup-php-8.5-fpm-nginx:2.1.0` (imagick from source with AVIF encode, node 24, bun, ffmpeg, mydumper 1.0.3, awscli)
- Upstream: phpredis from its development branch (6.3.0RC1) until a stable release supports 8.6; v5.2.1's fix for the stock `/index.php/...` open redirect (GHSA-3634-2fr7-xpw4)

## `serversideup-php-8.5-fpm-nginx`

## 2.2.0 - 2026-12-18

- Rebuild on serversideup v5.2.8 (base pinned to `8.5-fpm-nginx-v5.2.8`): PHP 8.5.13 → 8.5.14, php.net's 17 Dec 2026 security release (15 CVEs; CVE-2024-8928, aborted uploads leaving temp files, is the one that reaches the image as shipped; CVE-2026-150690 OPcache type confusion where OPcache is on)
- nginx stays 1.30.9; the brotli module is rebuilt

## 2.1.1 - 2026-12-11

- Rebuild on serversideup v5.2.5 (base pinned to `8.5-fpm-nginx-v5.2.5`): nginx 1.30.7 → 1.30.9, F5's six medium CVEs (CVE-2026-141128 TLS 1.3 worker crash with `SSL_MODE` mixed/full; CVE-2026-137663, CVE-2026-141132, CVE-2026-141133, CVE-2026-141135, CVE-2026-141138 need non-default config), plus 1.30.8's CVE-2026-132779 (`ssl_early_data`); the brotli module is rebuilt against 1.30.9
- From serversideup v5.2.1: the stock `/index.php/...` redirect no longer redirects off-site (GHSA-3634-2fr7-xpw4) and only redirects GET/HEAD
- PHP stays 8.5.13

## 2.1.0 - 2026-11-20

- Rebuild on serversideup v5.1.5 (base pinned to `8.5-fpm-nginx-v5.1.5`): PHP 8.5.12 → 8.5.13, php.net's 19 Nov 2026 security release (17 CVEs, 7 critical: CVE-2026-129182, CVE-2026-129474, CVE-2026-129496, CVE-2026-129289 PHP-FPM request smuggling, and the session RCEs CVE-2026-115560, CVE-2026-126714, CVE-2026-129481)
- nginx 1.30.6 → 1.30.7 (CVE-2026-123007, CVE-2026-118899 and seven more); the brotli module is rebuilt against 1.30.7
- From serversideup v5.1.3: PHP-FPM `security.limit_extensions = .php`, and the stock nginx PHP location 404s a missing script (GHSA-8wf6-vq49-m6w2)

## 2.0.0 - 2026-10-24

- Rebuild on serversideup v5.0.3 (base pinned to `8.5-fpm-nginx-v5.0.3`): PHP 8.5.12 and nginx 1.30.6 as before; session upload progress now off by default, the workaround for the unpatched CVE-2026-115560
- Breaking (serversideup v5): with `PHP_OPCACHE_ENABLE=1`, `PHP_OPCACHE_VALIDATE_TIMESTAMPS` defaults to `0`, so a bind-mounted dev container no longer sees code edits unless it sets `PHP_OPCACHE_VALIDATE_TIMESTAMPS=1`
- Breaking (serversideup v5): OPcache memory 128 → 256, interned strings 8 → 32, max accelerated files 10000 → 32531, realpath cache TTL 120 → 600, `session.cookie_httponly` on, s6 `dependencies` files moved to `dependencies.d/`
- `TRUSTED_PROXY` defaults to `cloudflare`: the same Docker-network and Cloudflare ranges with `CF-Connecting-IP` that v4 hard-coded in `remoteip.conf`, plus loopback

## 1.10.0 - 2026-10-22

- Rebuild on serversideup v4.5.3: PHP 8.5.10 → 8.5.12 (fixes two critical pre-auth RCEs, CVE-2026-109618 and CVE-2026-109619, plus 8.5.11's fixes), nginx 1.30.4 → 1.30.6
- Base pinned to the `8.5-fpm-nginx-v4.5.3` release tag: the floating `8.5-fpm-nginx` tag now tracks serversideup v5 (trusted-proxy and OPcache default changes)

## 1.9.0 - 2026-10-02

- Adds nginx's brotli filter module (`/usr/lib/nginx/modules/ngx_http_brotli_filter_module.so`), built against the image's own nginx from signature-checked source; apps opt in with `load_module` + `brotli on`
- Adds `libbrotli1` explicitly as the module's runtime dependency

## 1.8.0 - 2026-10-02

- Rebuild on the latest stable base image: PHP 8.5.8 → 8.5.10 (fixes CVE-2026-17544, CVE-2026-9672, CVE-2026-17543, CVE-2026-7260), Debian 13 package updates; nginx stays 1.30.4
- PHP 8.5.11 (11 further CVEs) is only on serversideup v5.0.0 betas so far; rebuild again once a stable tag carries it

## 1.7.0 - 2026-07-30

- Rebuild on the latest base image: serversideup v4.5.1, PHP 8.5.8, nginx 1.30.4 (fixes a 9.2/10 nginx CVE), Debian 13 trixie
- Bump `mydumper` from `0.21.3-1` to `1.0.3-1` (first stable/LTS line; `--enable-binlog` is now deprecated and the log defaults to stderr instead of stdout)
- Derive the Debian codename from `/etc/os-release` when fetching the `mydumper` `.deb` — the pin was still installing the bookworm build on a trixie base
- Node 24 (current LTS) and Bun unchanged

## 1.6.0 - 2026-05-15

- Add `libheif-plugin-aomenc` and `libheif-plugin-svtenc` so Imagick can encode AVIF (`writeImage` previously failed with `no encode delegate for this image format AVIF`)
- Rebuild on latest base image (serversideup v4.3.5), Node 24, Bun, and imagick

## 1.5.0 - 2026-02-16

- Add `zstd` and `awscli` packages
- Add `mydumper` for parallel database dumps (architecture-specific packages)
- Bump Node.js from v20 to v24

## 1.2.0 - 2026-02-16

- Add Bun runtime
- Fix Bun install path to `/usr/local`

## 1.1.1 - 2025-11-24

- Remove double installation of imagick
- Remove decrypt environment file startup script
- Add `docker-php-serversideup-s6-init` back in

## 1.0.4 - 2025-11-24

- Add best practice exit code to startup script

## 1.0.3 - 2025-11-22

- Streamline environment variable checks and improve readability
- Simplify decrypt file

## 1.0.1 - 2025-11-22

- Initial release based on `serversideup/php:8.5-fpm-nginx` (ServersideUp v4)
- PHP extensions: bcmath, gd, intl, ftp, exif, calendar, sockets, mysqli, imagick
- Imagick built from source for PHP 8.5 compatibility
- Node.js, ghostscript, ffmpeg included

---

## Previous images (archived)

### serversideup-php-8.4-fpm-apache

#### 1.3.1 - 2025-11-08

- Fix option name for artisan env decrypt command

#### 1.3.0 - 2025-09-08

- Add Veil env encrypting support

#### 1.2.0 - 2025-09-04

- Add mysqli extension
- Multi-architecture build support (amd64/arm64)
- Consolidate into single Dockerfile (remove arm64-specific build)

#### 1.0.0 - 2025-10-18

- Initial PHP 8.4 FPM Nginx image with entrypoint script

### serversideup-php-8.3-fpm-apache

#### 1.3.0 - 2025-09-08

- Add ghostscript
- Add skip decrypt if already done
- Add exif extension
