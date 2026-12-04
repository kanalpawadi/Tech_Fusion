#!/usr/bin/env bash
# Builds the website into dist/ and publishes it to Cloudflare Pages from this computer.
# (If Cloudflare Pages is connected to GitHub instead, just push to main — no need for this script.)
#   bash deploy-cloudflare.sh           -> publish to the live site
#   bash deploy-cloudflare.sh --draft   -> publish a preview link only
# The first run opens a browser window to log in to Cloudflare.
set -euo pipefail
cd "$(dirname "$0")"

PROJECT="tech-fusion"

bash build.sh

if [ "${1:-}" = "--draft" ]; then
  npx -y wrangler pages deploy dist --project-name "$PROJECT" --branch preview
else
  npx -y wrangler pages deploy dist --project-name "$PROJECT" --branch main
fi
