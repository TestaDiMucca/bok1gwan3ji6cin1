#!/usr/bin/env bash
# Source this file from a script that has changed to the repository root.
# Accept a newer patch/minor within the Node major pinned in .nvmrc.
required_node_version="$(tr -d '[:space:]' < .nvmrc)"
IFS=. read -r required_major required_minor required_patch <<< "$required_node_version"

node_is_compatible() {
  local version major minor patch
  command -v node >/dev/null 2>&1 || return 1
  version="$(node --version)"
  IFS=. read -r major minor patch <<< "${version#v}"
  [[ "$major" =~ ^[0-9]+$ && "$minor" =~ ^[0-9]+$ && "$patch" =~ ^[0-9]+$ ]] || return 1
  (( major == required_major && (minor > required_minor || (minor == required_minor && patch >= required_patch)) ))
}

if ! node_is_compatible; then
  nvm_script="${NVM_DIR:-$HOME/.nvm}/nvm.sh"
  if [[ ! -f "$nvm_script" ]]; then
    echo "Node $required_node_version or a compatible newer version is required. Install it with nvm." >&2
    exit 1
  fi
  # nvm is a shell function and must be loaded in this process.
  source "$nvm_script" --no-use
  nvm use --silent "$required_major" || exit 1
  if ! node_is_compatible; then
    echo "Node $required_node_version or a compatible newer version is required." >&2
    exit 1
  fi
fi
