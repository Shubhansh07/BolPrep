#!/bin/sh
# Runs before nginx starts: writes runtime settings into config.js.
# The app starts fine with no variables set (it then runs in demo mode).
set -e
CFG=/usr/share/nginx/html/config.js
url=$(printf '%s' "${BOLPREP_WEBHOOK_URL:-}" | sed -e 's/[&|"]/\\&/g')
max="${MAX_QUESTIONS:-8}"
case "$max" in ''|*[!0-9]*) max=8 ;; esac
sed -i -e "s|^  WEBHOOK_URL:.*|  WEBHOOK_URL: \"$url\",|" \
       -e "s|^  MAX_QUESTIONS:.*|  MAX_QUESTIONS: $max,|" "$CFG"
echo "bolprep: config written (webhook set: $([ -n "$url" ] && echo yes || echo no), max questions: $max)"
