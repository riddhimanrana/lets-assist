#!/usr/bin/env bash

set -euo pipefail
if [[ -z "${DEVELOPMENT_PROJECT_REF:-}" ]]; then
  echo "The Development Supabase project reference is required." >&2
  exit 1
fi
expected_details_url="https://supabase.com/dashboard/project/${DEVELOPMENT_PROJECT_REF}"
for attempt in $(seq 1 60); do
  checks_json="$(
    gh api \
      -H "Accept: application/vnd.github+json" \
      "repos/${GITHUB_REPOSITORY}/commits/${DEPLOYED_APP_SHA}/check-runs?filter=all&per_page=100"
  )"
  check_state="$(
    jq -r \
      --arg expected_details_url "${expected_details_url}" \
      '[
        .check_runs[]
        | select(
            .name == "Supabase Preview"
            and .app.slug == "supabase"
            and .details_url == $expected_details_url
          )
      ]
      | sort_by(.id) | last
      | if .status == "completed" and .conclusion == "success" then
          "success"
        elif . == null or .status != "completed" then
          "pending"
        else
          "failure"
        end' \
      <<< "${checks_json}"
  )"
  if [[ "${check_state}" == "success" ]]; then
    exit 0
  fi
  if [[ "${check_state}" == "failure" ]]; then
    echo "The exact Development SHA received a failed Supabase Preview check for the configured Development project." >&2
    exit 1
  fi
  sleep 10
done
echo "The exact Development SHA did not receive a successful Supabase Preview check for the configured Development project." >&2
exit 1
