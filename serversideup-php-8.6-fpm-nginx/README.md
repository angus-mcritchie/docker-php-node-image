### Build for multiple architectures and push to registry
```bash
cd serversideup-php-8.6-fpm-nginx && docker buildx build --no-cache --platform linux/amd64,linux/arm64 -t goolaman/serversideup-php-8.6-fpm-nginx:1.0.0 --push .
```

### Tag history
- `1.0.0` — first PHP 8.6 image, on serversideup v5.2.2 (`8.6-fpm-nginx-v5.2.2`): PHP 8.6.0, nginx 1.30.8 (CVE-2026-132779, `ssl_early_data` only). Same Dockerfile as `serversideup-php-8.5-fpm-nginx:2.1.0` apart from the base tag; same extensions (imagick still built from source, AVIF encode works). Upstream differences to know: serversideup builds 8.6 as ZTS (8.5 was NTS), phpredis comes from its development branch (reports 6.3.0RC1) until a stable release supports 8.6, and the stock `/index.php/...` redirect carries v5.2.1's open-redirect fix (GHSA-3634-2fr7-xpw4), which only matters to apps that use the stock `site-opts.d`.
