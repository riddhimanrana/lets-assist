#!/bin/bash
# File checks only. Never start, reset or connect to a database from this command.
set -euo pipefail
export LC_ALL=C
shopt -s nullglob dotglob

if [[ $# -gt 1 || ( $# -eq 1 && $1 != --verbose ) ]]; then
  echo "Usage: bun run db:validate [--verbose]" >&2
  exit 2
fi

files=(supabase/migrations/*.[sS][qQ][lL])
if [[ ${#files[@]} -eq 0 ]]; then
  echo "No migration files found in supabase/migrations." >&2
  exit 1
fi

# A C-locale glob orders fixed-width timestamps lexicographically. This lets
# even macOS Bash 3 check duplicates without parsing ls or spawning per file.
previous=""
missing=0
errors=0
for file in "${files[@]}"; do
  name=${file##*/}
  if [[ ! $name =~ ^[0-9]{14}_[a-z0-9_]+\.sql$ || ! -f $file || -L $file || ! -r $file ]]; then
    printf 'Invalid or unreadable migration %q\n' "$name" >&2
    errors=$((errors + 1))
    continue
  fi

  if [[ ${name:0:14} == "${previous:0:14}" ]]; then
    printf 'Duplicate migration timestamp in %s and %s\n' "$previous" "$name" >&2
    errors=$((errors + 1))
  fi
  previous=$name

  described=false
  for ((i = 0; i < 5; i++)); do
    IFS= read -r line || [[ -n $line ]] || break
    if [[ $line == --* ]]; then
      described=true
      break
    fi
  done < "$file"

  if [[ $described == false ]]; then
    missing=$((missing + 1))
    if [[ $# -eq 1 ]]; then printf '%s missing description comment\n' "$name"; fi
  elif [[ $# -eq 1 ]]; then
    printf '%s OK\n' "$name"
  fi
done

if [[ $errors -gt 0 ]]; then exit 1; fi
printf 'Validated %d migration files with unique timestamps. No database was changed.\n' "${#files[@]}"
if [[ $missing -gt 0 ]]; then
  printf 'Found %d missing description comments in the first five lines. Use --verbose for filenames.\n' "$missing"
fi
echo "Replay and security checks were not run. Use bun run db:test:redesign for an owned isolated stack."
