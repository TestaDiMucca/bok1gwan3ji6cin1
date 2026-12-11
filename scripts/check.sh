#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
repo_root="$(pwd -P)"

usage() {
  cat <<'HELP'
Usage: bash scripts/check.sh [types | lint FILE... | format FILE... | prettier FILE... | shell FILE... | test FILE... [-t FILTER] | browser FILE... [-g FILTER]]
Run without arguments to load .test.env when present, or show the interactive menu. Paths must be existing files in this repository.
HELP
}

fail() { echo "$*" >&2; exit 2; }

load_config() {
  local config_file="$repo_root/.test.env" line key value check_seen=0 filter_seen=0
  [[ ! -L "$config_file" && -f "$config_file" ]] || fail '.test.env must be a regular, non-symlink file.'

  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    [[ -z "$line" || "$line" == \#* ]] && continue
    [[ "$line" == *=* ]] || fail "Invalid .test.env line: $line"
    key="${line%%=*}"
    value="${line#*=}"
    case "$key" in
      CHECK)
        (( check_seen == 0 )) || fail '.test.env can contain only one CHECK entry.'
        [[ -n "$value" ]] || fail 'CHECK cannot be empty in .test.env.'
        mode="$value"
        check_seen=1
        ;;
      FILE)
        [[ -n "$value" ]] || fail 'FILE cannot be empty in .test.env.'
        paths+=("$value")
        ;;
      FILTER)
        (( filter_seen == 0 )) || fail '.test.env can contain only one FILTER entry.'
        name_filter="$value"
        filter_seen=1
        ;;
      *) fail "Unknown .test.env key: $key" ;;
    esac
  done < "$config_file"

  (( check_seen == 1 )) || fail '.test.env must contain a CHECK entry.'
  if (( filter_seen == 1 )) && [[ "$mode" != test && "$mode" != browser ]]; then
    fail 'FILTER is only valid for test or browser checks.'
  fi
}

interactive() {
  local selection path filter
  if [[ ! -t 0 ]]; then
    fail "Interactive checks need terminal input. Run 'bash $repo_root/scripts/check.sh' in an interactive terminal without arguments."
  fi
  printf 'Focused check:\n  1. Type check\n  2. Lint files\n  3. Tests\n  4. Browser tests\n  5. Format check\n  6. Shell syntax\n  7. Format files with Prettier\nSelect a check: '
  IFS= read -r selection || exit 1
  case "$selection" in
    1|types) mode=types ;;
    2|lint) mode=lint ;;
    3|test) mode=test ;;
    4|browser) mode=browser ;;
    5|format) mode=format ;;
    6|shell) mode=shell ;;
    7|prettier) mode=prettier ;;
    *) fail 'Choose a listed check.' ;;
  esac
  if [[ "$mode" != types ]]; then
    printf 'Enter file paths, one per line. Enter a blank line to finish.\n'
    while true; do
      printf 'File: '
      IFS= read -r path || exit 1
      [[ -n "$path" ]] || break
      paths+=("$path")
    done
    if [[ "$mode" == test || "$mode" == browser ]]; then
      printf 'Optional test-name filter: '
      IFS= read -r filter || exit 1
      [[ -z "$filter" ]] || name_filter="$filter"
    fi
  fi
}

mode="${1:-}"
paths=()
name_filter=''
if [[ -z "$mode" ]]; then
  config_file="$repo_root/.test.env"
  if [[ -e "$config_file" || -L "$config_file" ]]; then
    load_config
  else
    interactive
  fi
else
  shift
  case "$mode" in
    -h|--help|help) usage; exit 0 ;;
    types|lint|test|browser|format|prettier|shell) ;;
    *) usage >&2; fail 'Choose a supported check.' ;;
  esac
  while (( $# )); do
    case "$1" in
      -t|-g)
        if [[ ( "$1" == -t && "$mode" != test ) || ( "$1" == -g && "$mode" != browser ) || -n "$name_filter" || $# -lt 2 || -z "$2" ]]; then
          fail 'Use one nonempty -t filter for tests or -g filter for browser tests.'
        fi
        name_filter="$2"
        shift 2
        ;;
      -*) fail "Unsupported option: $1" ;;
      *) paths+=("$1"); shift ;;
    esac
  done
fi

if [[ "$mode" == types ]]; then
  (( ${#paths[@]} == 0 )) || fail 'The type check does not accept file paths.'
else
  (( ${#paths[@]} > 0 )) || fail 'Enter at least one file path for a focused check.'
fi
for path in "${paths[@]+"${paths[@]}"}"; do
  case "$path" in
    /*|-*|..|../*|*/../*|*/..) fail "Use a repository-relative path: $path" ;;
  esac
  [[ -f "$path" && ! -L "$path" ]] || fail "File not found or is a symlink: $path"
  file_directory="$(cd -P "$(dirname "$path")" && pwd -P)"
  [[ "$file_directory" == "$repo_root" || "$file_directory" == "$repo_root/"* ]] || fail "File is outside the repository: $path"
  case "$mode:$path" in
    test:src/*.test.ts|test:src/*.test.tsx|browser:tests/browser/*.spec.ts|lint:*|format:*|prettier:*|shell:*.sh) ;;
    *) fail "Invalid $mode file: $path" ;;
  esac
done

if [[ "$mode" == shell ]]; then
  for path in "${paths[@]}"; do
    printf 'Running: bash -n %q\n' "$path"
    bash -n "$path"
  done
  exit 0
fi

source scripts/check-node.sh
case "$mode" in
  types) command=(npm run typecheck) ;;
  lint) command=(./node_modules/.bin/eslint --max-warnings 0 -- "${paths[@]}") ;;
  format) command=(./node_modules/.bin/prettier --check -- "${paths[@]}") ;;
  prettier) command=(./node_modules/.bin/prettier --write -- "${paths[@]}") ;;
  test)
    command=(./node_modules/.bin/vitest run "${paths[@]}")
    [[ -z "$name_filter" ]] || command+=(-t "$name_filter")
    ;;
  browser)
    command=(bash scripts/test-browser.sh "${paths[@]}")
    [[ -z "$name_filter" ]] || command+=(-g "$name_filter")
    ;;
esac
printf 'Running:'
printf ' %q' "${command[@]}"
printf '\n'
exec "${command[@]}"
