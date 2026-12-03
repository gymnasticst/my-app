#!/usr/bin/env bash
# Put the selected CodeAgent launcher directory first and remove duplicate entries.
# This matters when an older global ca binary is already earlier in PATH.
prepend_path() {
  local directory="${1:?prepend_path requires a directory}"
  local current="${PATH:-}"
  local old_ifs="$IFS"
  local entry
  local next="$directory"
  local -a entries=()

  IFS=:
  read -r -a entries <<< "$current"
  IFS="$old_ifs"

  for entry in "${entries[@]}"; do
    [[ -z "$entry" || "$entry" == "$directory" ]] && continue
    next="$next:$entry"
  done

  PATH="$next"
  export PATH
}
