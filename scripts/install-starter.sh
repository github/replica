#!/usr/bin/env bash
set -euo pipefail
unset CDPATH
unset TAR_OPTIONS

usage() {
  printf 'Usage: %s [--starter <id>] <new-repository-directory>\n       %s --list\n' "$0" "$0"
}
if [[ $# -eq 0 ]]; then
  usage >&2
  exit 2
fi
if [[ $# -eq 1 && ( "$1" == --help || "$1" == -h ) ]]; then
  usage
  exit 0
fi

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

invocation="$(pwd -P)"
# Run from the invocation directory so relative destinations resolve there.
resolve_destination() {
  local argument="$1" name parent
  if [[ "$OSTYPE" == cygwin* || "$OSTYPE" == msys* ]]; then
    argument="$(cygpath -u -- "$argument")"
  fi
  name="$(basename -- "$argument")"
  if [[ -z "$name" || "$name" == "." || "$name" == ".." || "$name" == "/" ]] ||
     ! parent="$(cd -- "$(dirname -- "$argument")" && pwd -P)"; then
    fail 'Destination must have an existing parent directory.'
  fi
  destination="${parent%/}/$name"
  if [[ -e "$destination" || -L "$destination" ]]; then
    fail "Destination already exists: $destination"
  fi
}

# Refuse an identifiable destination before downloading. Full argument
# validation needs the downloaded catalog helper.
last="${*: -1}"
previous=""
if [[ $# -gt 1 ]]; then
  previous="${*: -2:1}"
fi
if [[ "$last" != -* && "$previous" != --starter ]]; then
  resolve_destination "$last"
fi

if ! temporary="$(mktemp -d "$invocation/.replica-download.XXXXXX")"; then
  fail 'Could not create a temporary download directory. Run the installer from a writable directory.'
fi
active=""
cleanup() {
  local status=$?
  trap '' INT TERM
  if [[ -n "$active" ]]; then
    kill -TERM "$active" 2>/dev/null || true
    wait "$active" 2>/dev/null || true
  fi
  rm -rf -- "$temporary" || status=1
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

run_and_wait() {
  local status=0
  "$@" &
  active=$!
  wait "$active" || status=$?
  active=""
  return "$status"
}

cd -- "$temporary"
archive="replica.tar.gz"
if ! run_and_wait curl -q -fLSs --output "$archive" \
    'https://github.com/github/replica/archive/refs/heads/main.tar.gz'; then
  fail 'Could not download the Replica source archive. Check your network connection and access to GitHub, then try again.'
fi

# Use a UTF-8 locale with predictable case matching for archive names.
utf8_locale=""
if ! locales="$(locale -a)"; then
  fail 'Could not list installed locales. Enable a UTF-8 locale before retrying.'
fi
for preference in neutral us-english english other; do
  while IFS= read -r candidate; do
    case "$candidate" in
      *[Uu][Tt][Ff]*8*) ;;
      *) continue ;;
    esac
    case "$preference:$candidate" in
      neutral:C.[Uu][Tt][Ff]*8*|us-english:en_US.[Uu][Tt][Ff]*8*|english:en[_-]*.[Uu][Tt][Ff]*8*|other:*) ;;
      *) continue ;;
    esac
    if [[ "$(LC_ALL="$candidate" locale charmap 2>/dev/null)" == "UTF-8" ]] &&
       (
         export LC_ALL="$candidate"
         shopt -s nocasematch
         [[ I == i && $'\303\211' == $'\303\251' ]]
       ) 2>/dev/null; then
      utf8_locale="$candidate"
      break
    fi
  done <<< "$locales"
  [[ -z "$utf8_locale" ]] || break
done
[[ -n "$utf8_locale" ]] || fail 'A UTF-8 locale with case-insensitive filename matching is required. Enable one before retrying.'
export LC_ALL="$utf8_locale"
# Relative archive names keep GNU tar from interpreting a Windows drive as a host.
if ! tar -tzf "$archive" > members || ! tar -tvzf "$archive" > types; then
  fail 'Could not read the Replica source archive.'
fi
if [[ "$(wc -l < members)" != "$(wc -l < types)" ]]; then
  fail 'Replica source archive has an invalid listing.'
fi

root="replica-main"
script="scripts/create-prototype-repo.sh"
helper="scripts/starter-catalog.sh"
catalog="starters/catalog.tsv"
unsafe='[[:cntrl:]\\:<>"|?*]|[. ](/|$)'
device='(^|/)([Cc][Oo][Nn]|[Pp][Rr][Nn]|[Aa][Uu][Xx]|[Nn][Uu][Ll]|[Cc][Oo][Mm][0-9]|[Ll][Pp][Tt][0-9])([./]|$)'
git_metadata='(^|/)\.[Gg][Ii][Tt](/|$)'
has_script=0
has_helper=0
has_catalog=0
has_skills=0
has_templates=0
starter_directory=""
is_selected() {
  case "$1" in
    ""|starters|starters/shared|starters/shared/*|scripts|"$catalog"|"$helper"|"$script") return 0 ;;
  esac
  [[ -n "$starter_directory" && ( "$1" == "$starter_directory" || "$1" == "$starter_directory/"* ) ]]
}

check_archive_paths() {
  : > selected
  while IFS= read -r member; do
    IFS= read -r type <&3 || fail 'Replica source archive has an invalid listing.'
    normalized=""
    remaining="$member"
    while [[ -n "$remaining" ]]; do
      component="${remaining%%/*}"
      if [[ "$remaining" == */* ]]; then
        remaining="${remaining#*/}"
      else
        remaining=""
      fi
      case "$component" in
        ""|.) ;;
        ..)
          if [[ "$normalized" == */* ]]; then
            normalized="${normalized%/*}"
          else
            normalized=""
          fi
          ;;
        *) normalized="${normalized:+$normalized/}$component" ;;
      esac
    done
    [[ "$member" != */ ]] || normalized="$normalized/"
    path="${member#"$root/"}"
    path="${path%/}"
    normalized_path="${normalized#"$root/"}"
    normalized_path="${normalized_path%/}"
    if { [[ "$member" == "$root/"* ]] && is_selected "$path"; } ||
       { [[ "$normalized" == "$root/"* ]] && is_selected "$normalized_path"; }; then
      if [[ "$member" != "$normalized" || "$member" != "$root/"* ||
            "$path" == /* || "$path" == */ || "$path" == *//* ||
            "$path" =~ $unsafe || "$path" =~ $device ]]; then
        fail "Replica source archive contains an unsafe path: $member"
      fi
      if [[ "$path" == starters/* && "$path" =~ $git_metadata ]]; then
        fail 'Replica source archive contains Git metadata.'
      fi
      expected="-"
      if [[ "$member" == */ ]]; then
        expected="d"
      fi
      if [[ "${type:0:1}" != "$expected" ]]; then
        fail "Replica source archive contains a linked or unsupported file: $member"
      fi
      printf '%s\n' "$path" >> selected
    fi
    case "$path" in
      "$script") has_script=1 ;;
      "$helper") has_helper=1 ;;
      "$catalog") has_catalog=1 ;;
      starters/shared/.agents/skills/setup-skills/SKILL.md) has_skills=1 ;;
      starters/shared/.agents/context-templates/SKILL.md) has_templates=1 ;;
    esac
  done < members 3< types
}

# Compare whole names with Bash's Unicode-aware matching. Validation above
# rejects newlines, so they can separate paths without making partial matches.
check_duplicates() (
  shopt -s nocasematch
  local seen=$'\n' path key
  while IFS= read -r path; do
    key=$'\n'"$path"$'\n'
    if [[ "$seen" == *"$key"* ]]; then
      fail "Replica source archive contains a duplicate path: $path"
    fi
    seen+="$path"$'\n'
  done < selected
)
check_archive_paths
check_duplicates

if (( ! has_script || ! has_helper || ! has_catalog || ! has_skills || ! has_templates )); then
  fail 'Replica source archive is missing the starter catalog, shared skills or setup scripts.'
fi
if ! tar -xzf "$archive" -- "$root/$catalog" "$root/$helper" "$root/$script"; then
  fail 'Could not extract the Replica setup files.'
fi
for path in "$catalog" "$helper" "$script"; do
  if [[ ! -f "$root/$path" || -L "$root/$path" ]]; then
    fail 'Replica source archive is missing the starter catalog, shared skills or setup scripts.'
  fi
done

source "$root/$helper"
parse_starter_arguments "$@" || exit
if ((show_help)); then
  usage
  exit 0
fi
if ((list_starters)); then
  run_and_wait "$BASH" "$root/$script" --list
  exit
fi
read_starter_catalog "$root/$catalog" || exit
select_starter || exit
check_archive_paths
check_duplicates
if [[ -z "$destination_argument" ]]; then
  usage >&2
  exit 2
fi
cd -- "$invocation"
resolve_destination "$destination_argument"
cd -- "$temporary"
if ! tar -xzf "$archive" -- "$root/starters/shared" "$root/$starter_directory"; then
  fail 'Could not extract the selected Replica starter and shared tooling.'
fi

run_and_wait "$BASH" "$root/$script" --starter "$starter_id" -- "$destination"
