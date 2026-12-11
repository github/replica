#!/usr/bin/env bash
set -euo pipefail
unset CDPATH

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

source_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
source "$source_root/scripts/starter-catalog.sh"
parse_starter_arguments "$@" || exit
if ((show_help)); then
  starter_usage
  exit 0
fi
read_starter_catalog "$source_root/starters/catalog.tsv" || exit
if ((list_starters)); then
  print_starter_catalog
  exit 0
fi
select_starter || exit
if [[ -z "$destination_argument" ]]; then
  starter_usage >&2
  exit 2
fi

argument="$destination_argument"
starter_git=(git)
if [[ "$OSTYPE" == cygwin* || "$OSTYPE" == msys* ]]; then
  argument="$(cygpath -u -- "$argument")"
  starter_git+=(-c core.longpaths=true)
fi
name="$(basename -- "$argument")"
if [[ -z "$name" || "$name" == "." || "$name" == ".." || "$name" == "/" ]] ||
   ! parent="$(cd -- "$(dirname -- "$argument")" && pwd -P)"; then
  fail 'Destination must have an existing parent directory.'
fi
destination="${parent%/}/$name"

within() {
  local root="$1" path="$2"
  while true; do
    [[ "$path" -ef "$root" ]] && return 0
    [[ "$path" == "/" ]] && return 1
    path="${path%/*}"
    path="${path:-/}"
  done
}

internal_root="${REPLICA_INTERNAL_STARTER_ROOT:-}"
if [[ -n "$internal_root" ]] && ! internal_root="$(cd -- "$internal_root" && pwd -P)"; then
  fail 'Internal starter root must be an existing directory.'
fi
if within "$source_root" "$parent" &&
   { [[ -z "$internal_root" ]] || ! within "$internal_root" "$parent"; }; then
  fail 'Create the new repository outside the Replica checkout.'
fi
if [[ -e "$destination" || -L "$destination" ]]; then
  fail "Destination already exists: $destination"
fi
bundles=(starters/shared "$starter_directory")
for bundle in "${bundles[@]}"; do
  if [[ ! -d "$source_root/$bundle" || -L "$source_root/$bundle" ]]; then
    fail "Starter directory is missing or linked: $bundle"
  fi
done

temporary="$(mktemp -d "$parent/.replica-starter.XXXXXX")"
created=""
cleanup() {
  local status=$?
  trap '' INT TERM
  rm -rf -- "$temporary" || status=1
  if [[ -n "$created" ]]; then
    rm -rf -- "$created" || status=1
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

unsafe='[[:cntrl:]\\:<>"|?*]|[. ](/|$)'
device='(^|/)([Cc][Oo][Nn]|[Pp][Rr][Nn]|[Aa][Uu][Xx]|[Nn][Uu][Ll]|[Cc][Oo][Mm][0-9]|[Ll][Pp][Tt][0-9])([./]|$)'
git_metadata='(^|/)\.[Gg][Ii][Tt](/|$)'
safe_path() {
  [[ -n "$1" && "$1" != /* && "$1" != */ && "$1" != *//* &&
     ! "$1" =~ $unsafe && ! "$1" =~ $device && ! "$1" =~ $git_metadata ]]
}

files="$temporary/files"
mkdir -- "$files"
count=0
copy_file() {
  local path="$1" source="$starter/$1" directory="$1"
  safe_path "$path" || fail "Unsupported starter entry: $bundle/$path"
  while [[ "$directory" == */* ]]; do
    directory="${directory%/*}"
    if [[ -L "$starter/$directory" || ! -d "$starter/$directory" ]]; then
      fail "Linked starter directory or missing directory: $bundle/$directory"
    fi
    if [[ -L "$files/$directory" || ( -e "$files/$directory" && ! -d "$files/$directory" ) ]]; then
      fail "Starter file collision between starters/shared and $starter_directory: $path"
    fi
  done
  if [[ ! -f "$source" || -L "$source" ]]; then
    fail "Starter file is missing or is not a regular file: $source"
  fi
  if [[ -e "$files/$path" || -L "$files/$path" ]]; then
    fail "Starter file collision between starters/shared and $starter_directory: $path"
  fi
  if [[ "$path" == */* ]]; then
    mkdir -p -- "$files/${path%/*}"
  fi
  cp -p -- "$source" "$files/$path"
  ((count += 1))
}

# Git for Windows and Git Bash can spell the same checkout C:/... and /c/....
tracked=0
if checkout="$(git -C "$source_root" rev-parse --show-toplevel 2>/dev/null)" &&
   [[ "$checkout" -ef "$source_root" ]]; then
  tracked=1
elif [[ -e "$source_root/.git" || -L "$source_root/.git" ]]; then
  fail 'Could not inspect the Replica checkout with Git.'
fi
for bundle in "${bundles[@]}"; do
  starter="$source_root/$bundle"
  if ((tracked)); then
    git -C "$source_root" ls-files --cached --stage -z -- "$bundle/" > "$temporary/manifest"
    while IFS= read -r -d '' entry; do
      metadata="${entry%%$'\t'*}"
      path="${entry#*$'\t'}"
      mode="${metadata%% *}"
      stage="${metadata##* }"
      if [[ ( "$mode" != 100644 && "$mode" != 100755 ) || "$stage" != 0 ||
            "$path" != "$bundle"/* ]]; then
        fail "Unsupported starter entry: $path"
      fi
      copy_file "${path#"$bundle"/}"
    done < "$temporary/manifest"
  else
    find "$starter" -mindepth 1 -print0 > "$temporary/manifest"
    while IFS= read -r -d '' file; do
      path="${file#"$starter/"}"
      safe_path "$path" || fail "Starter archive contains Git metadata or an unsafe path: $bundle/$path"
      if [[ -L "$file" || ( ! -d "$file" && ! -f "$file" ) ]]; then
        fail "Starter archive contains an unsupported file: $bundle/$path"
      fi
      if [[ -f "$file" ]]; then
        copy_file "$path"
      fi
    done < "$temporary/manifest"
  fi
done

if [[ ! -f "$files/.agents/skills/setup-skills/SKILL.md" ||
      ! -f "$files/.agents/context-templates/SKILL.md" ]]; then
  fail 'Starter skills or context templates are missing or linked.'
fi

"${starter_git[@]}" init -q --initial-branch=main "$files"
if [[ "$OSTYPE" == cygwin* || "$OSTYPE" == msys* ]]; then
  "${starter_git[@]}" -C "$files" config --local core.longpaths true
fi
# A Windows Replica checkout may provide CRLF copies; the starter's .gitattributes stores LF.
if ! "${starter_git[@]}" -C "$files" -c core.safecrlf=false add --force --all -- . ||
   ! "${starter_git[@]}" -C "$files" commit -q -m 'chore: initialize prototype'; then
  fail 'Could not create the initial commit. Check the Git error above, then configure your Git identity or resolve signing or hook failures before retrying.'
fi
# Rewrite the copied files from the commit so the working tree uses the committed line endings.
if ! "${starter_git[@]}" -C "$files" rm -r -q --cached -- . ||
   ! "${starter_git[@]}" -C "$files" reset -q --hard; then
  fail 'Could not check out the initial commit.'
fi

# Defer an interrupt until we know whether this process owns the destination.
interrupted=0
trap 'interrupted=130' INT
trap 'interrupted=143' TERM
mkdir -- "$destination"
created="$destination"
trap 'exit 130' INT
trap 'exit 143' TERM
((interrupted == 0)) || exit "$interrupted"
cp -Rp -- "$files/." "$destination/"
created=""

printf 'Created %s from %s (%s) with %s files committed on main in a new Git repository.\n' \
  "$destination" "$starter_name" "$starter_id" "$count"
printf 'Start a new agent session in that directory. Follow AGENTS.md and README.md to run the included app.\n'
