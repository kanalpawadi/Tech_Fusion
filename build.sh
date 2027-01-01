#!/usr/bin/env bash
# Copies only the files the website needs into dist/ (used by deploy.sh, Netlify and Cloudflare Pages).
set -euo pipefail
cd "$(dirname "$0")"

rm -rf dist
mkdir -p dist/assets
cp index.html invoice.html invoice-page.js privacy.html install.html install.js manifest.json styles.css script.js reviews.js invoice.js fireworks.js motion-effects.js favicon.ico apple-touch-icon.png robots.txt sitemap.xml dist/
# Student accounts + admin panel
cp login.html login.js reset-password.html reset-password.js dashboard.html dashboard.js admin.html admin.js \
   ui.js push.js sw.js portal.js portal.css supabase-config.js dist/
# Cloudflare Pages response headers
cp _headers dist/
cp -r icons dist/
cp -r assets/photos assets/instagram dist/assets/
cp assets/*.jpg dist/assets/ 2>/dev/null || true
echo "Built dist/ ($(find dist -type f | wc -l) files)"
