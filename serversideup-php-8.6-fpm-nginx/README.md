### Build for multiple architectures and push to registry
```bash
cd serversideup-php-8.6-fpm-nginx && docker buildx build --no-cache --platform linux/amd64,linux/arm64 -t goolaman/serversideup-php-8.6-fpm-nginx:1.1.0 --push .
```

### Tag history
- `1.1.0` — rebuild on serversideup v5.2.8 (`8.6-fpm-nginx-v5.2.8`): PHP 8.6.0 → 8.6.1 (php.net's 17 Dec 2026 security release: 15 CVEs, see `serversideup-php-8.5-fpm-nginx` 2.2.0) and nginx 1.30.8 → 1.30.9 (v5.2.5's six medium CVEs, among them CVE-2026-141128). The brotli module is rebuilt against 1.30.9.
- `1.0.0` — first PHP 8.6 image, on serversideup v5.2.2 (`8.6-fpm-nginx-v5.2.2`): PHP 8.6.0, nginx 1.30.8 (CVE-2026-132779, `ssl_early_data` only). Same Dockerfile as `serversideup-php-8.5-fpm-nginx:2.1.0` apart from the base tag; same extensions (imagick still built from source, AVIF encode works). Upstream differences to know: serversideup builds 8.6 as ZTS (8.5 was NTS), phpredis comes from its development branch (reports 6.3.0RC1) until a stable release supports 8.6, and the stock `/index.php/...` redirect carries v5.2.1's open-redirect fix (GHSA-3634-2fr7-xpw4), which only matters to apps that use the stock `site-opts.d`.
