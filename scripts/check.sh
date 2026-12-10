#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
repo_root="$(pwd -P)"

usage() {
  cat <<'HELP'
Usage: bash scripts/check.sh [types | lint FILE... | test FILE... [-t FILTER] | browser FILE... [-g FILTER]]
Run without arguments for the interactive menu. Paths must be existing files in this repository.
HELP
}

fail() { echo "$*" >&2; exit 2; }

interactive() {
  local selection path filter
  printf 'Focused check:\n  1. Type check\n  2. Lint files\n  3. Tests\n  4. Browser tests\nSelect a check: '
  IFS= read -r selection || exit 1
  case "$selection" in
    1|types) mode=types ;;
    2|lint) mode=lint ;;
    3|test) mode=test ;;
    4|browser) mode=browser ;;
    *) fail 'Choose 1, 2, 3, or 4.' ;;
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
  interactive
else
  shift
  case "$mode" in
    -h|--help|help) usage; exit 0 ;;
    types|lint|test|browser) ;;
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
    test:src/*.test.ts|browser:tests/browser/*.spec.ts|lint:*) ;;
    *) fail "Invalid $mode file: $path" ;;
  esac
done

source scripts/check-node.sh
case "$mode" in
  types) command=(npm run typecheck) ;;
  lint) command=(./node_modules/.bin/eslint --max-warnings 0 -- "${paths[@]}") ;;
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
