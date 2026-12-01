#!/usr/bin/env bash

set -euo pipefail
for attempt in $(seq 1 60); do
  status="$(gh api --paginate --slurp \
    "repos/${GITHUB_REPOSITORY}/commits/${DEPLOYED_APP_SHA}/statuses?per_page=100" \
    | jq -r '[.[][] | select(.context == "Vercel")] | max_by(.id)
      | if . == null then "pending"
        elif .creator.login != "vercel[bot]" or
          ((.target_url // "") | startswith("https://vercel.com/") | not) then "untrusted"
        else .state end')"
  case "${status}" in
    success) exit 0 ;;
    pending) sleep 10 ;;
    *)
      echo "The latest Vercel status for the Development SHA was unsuccessful or untrusted." >&2
      exit 1
      ;;
  esac
done
echo "The exact Development SHA did not receive a successful Vercel check." >&2
exit 1
