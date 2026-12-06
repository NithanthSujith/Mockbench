#!/usr/bin/env bash
# Mockbench setup: writes .env on first run, then shows or changes single settings in it.
#
#   bash scripts/setup.sh                  ask for each value (press Enter to accept the suggestion)
#   bash scripts/setup.sh --defaults       no questions: generate the secrets, keep every default
#                                          (MOCKBENCH_HOSTNAME becomes <this machine's hostname>.local)
#   bash scripts/setup.sh --force          overwrite an existing .env instead of leaving it alone
#
#   bash scripts/setup.sh --list [--json]  every setting: type, value in .env, default, meaning
#   bash scripts/setup.sh --get KEY        one value from .env, or its default (secrets: never)
#   bash scripts/setup.sh --set KEY=VALUE [KEY=VALUE...]
#                                          validate, then change only those lines of .env;
#                                          apply with: docker compose up -d
#
# Settings, their types and descriptions come from .env.example (the catalog), so a setting added
# there is listed, validated and written without a change here. Reference:
# docs/site/environment-variables.md. Exit codes: 0 done, 1 no .env / unknown key for --get,
# 2 bad usage or value (nothing written). Without a terminal the first run behaves as --defaults.
set -eu

# Works both as scripts/setup.sh in a checkout and as a standalone setup.sh downloaded next to
# docker-compose.pull.yml from a release: run wherever .env.example actually is.
cd "$(dirname "$0")"
[ -f .env.example ] || cd ..

usage_error() {
  echo "setup: $1 (try --help)" >&2
  exit 2
}

DEFAULTS=0
FORCE=0
MODE=''
JSON=0
GET_KEY=''
SET_ITEMS=()
set_mode() {
  [ -z "$MODE" ] || [ "$MODE" = "$1" ] || usage_error "--$MODE and --$1 cannot be combined"
  MODE=$1
}
while [ $# -gt 0 ]; do
  case "$1" in
    --defaults | -d) DEFAULTS=1 ;;
    --force | -f) FORCE=1 ;;
    --list) set_mode list ;;
    --json) JSON=1 ;;
    --get)
      set_mode get
      [ $# -ge 2 ] || usage_error '--get needs a KEY'
      GET_KEY=$2
      shift
      ;;
    --set)
      set_mode set
      [ $# -ge 2 ] || usage_error '--set needs KEY=VALUE'
      SET_ITEMS+=("$2")
      shift
      ;;
    --help | -h)
      awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"
      exit 0
      ;;
    *=*)
      [ "$MODE" = set ] || usage_error "unknown option '$1'"
      SET_ITEMS+=("$1")
      ;;
    *) usage_error "unknown option '$1'" ;;
  esac
  shift
done
if [ -n "$MODE" ] && { [ "$DEFAULTS" -eq 1 ] || [ "$FORCE" -eq 1 ]; }; then
  usage_error "--$MODE cannot be combined with --defaults or --force"
fi
[ "$JSON" -eq 0 ] || [ "$MODE" = list ] || usage_error '--json goes with --list'

if [ ! -f .env.example ]; then
  echo "setup: .env.example is missing — run this from a Mockbench checkout," >&2
  echo "       or keep it next to setup.sh (a release's default.env.example saved as .env.example)." >&2
  exit 1
fi

# ---- The catalog: .env.example parsed into parallel arrays (bash 3.2 has no associative ones) ----
# Per setting: "# @type <type>", 1-3 "# " description lines, then KEY=default or "# KEY=".
CAT_KEYS=()
CAT_TYPES=()
CAT_DEFS=()
CAT_HASDEF=()
CAT_DESC1=()
CAT_DESC=()
RE_ENTRY='^(# ?)?([A-Z][A-Z0-9_]*)=(.*)$'
load_catalog() {
  local line type='' desc='' first='' open=0
  while IFS= read -r line || [ -n "$line" ]; do
    line=${line%$'\r'}
    if [[ $line == '# @type '* ]]; then
      type=${line#'# @type '}
      desc=''
      first=''
      open=1
    elif [ "$open" -eq 1 ] && [[ $line =~ $RE_ENTRY ]]; then
      CAT_KEYS+=("${BASH_REMATCH[2]}")
      CAT_TYPES+=("$type")
      CAT_DESC1+=("$first")
      CAT_DESC+=("$desc")
      if [ -n "${BASH_REMATCH[1]}" ]; then
        CAT_HASDEF+=(0)
        CAT_DEFS+=('')
      else
        CAT_HASDEF+=(1)
        CAT_DEFS+=("${BASH_REMATCH[3]}")
      fi
      open=0
    elif [ "$open" -eq 1 ] && [[ $line == '# '* ]]; then
      [ -n "$first" ] || first=${line#'# '}
      desc="${desc:+$desc }${line#'# '}"
    fi
  done <.env.example
}
load_catalog

IDX=0
cat_index() { # cat_index <KEY>: sets IDX; fails for a key the catalog does not know
  IDX=0
  while [ "$IDX" -lt "${#CAT_KEYS[@]}" ]; do
    [ "${CAT_KEYS[$IDX]}" = "$1" ] && return 0
    IDX=$((IDX + 1))
  done
  return 1
}

default_of() { # default_of <KEY>: the value .env.example ships for KEY
  if cat_index "$1"; then printf '%s' "${CAT_DEFS[$IDX]}"; fi
}

desc_of() { # desc_of <KEY>: the first description line of KEY
  if cat_index "$1"; then printf '%s' "${CAT_DESC1[$IDX]}"; fi
}

# ---- Validation: the same rules apps/api/src/config.ts applies (scripts/setup.test.ts checks) ----
RE_HOST='^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$'
RE_VERSION='^v[0-9]+\.[0-9]+(\.[0-9]+(-[0-9A-Za-z.-]+)?)?$'
lower() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]'; }

accepts_of() { # accepts_of <type>
  case "$1" in
    port) echo 'an integer from 1 to 65535' ;;
    int) echo 'an integer of at least 1' ;;
    'int?') echo 'an integer of at least 1, or empty for unset' ;;
    bool) echo 'true or false' ;;
    enum\ *) echo "one of: $(printf '%s' "${1#enum }" | sed 's/|/, /g')" ;;
    hostname) echo 'a bare hostname such as legion-pc.local (no http://, port or path), or empty for unset' ;;
    version) echo 'latest or a release tag such as v0.1.0, or empty for latest' ;;
    secret) echo 'any non-empty value without spaces, quotes, $, backticks or backslashes' ;;
    *) echo "a value of type '$1'" ;;
  esac
}

NORM=''
HINT=''
check_value() { # check_value <type> <value>: sets NORM (the value to write) and HINT; fails if invalid
  local type=$1 v=$2 bare word
  NORM=$v
  HINT=''
  if [ -z "$v" ]; then
    case "$type" in 'int?' | hostname | version) return 0 ;; esac
    return 1
  fi
  case "$type" in
    port) [[ $v =~ ^[0-9]{1,5}$ ]] && [ "$((10#$v))" -ge 1 ] && [ "$((10#$v))" -le 65535 ] ;;
    int | 'int?') [[ $v =~ ^0*[1-9][0-9]*$ ]] ;;
    bool)
      case "$(lower "$v")" in
        true | 1) NORM=true ;;
        false | 0) NORM=false ;;
        *) return 1 ;;
      esac
      ;;
    enum\ *)
      for word in $(printf '%s' "${type#enum }" | tr '|' ' '); do
        [ "$word" = "$v" ] && return 0
      done
      return 1
      ;;
    hostname)
      NORM=$(lower "$v")
      [ "${#NORM}" -le 253 ] && [[ $NORM =~ $RE_HOST ]] && return 0
      bare=${NORM#*://}
      bare=${bare%%/*}
      bare=${bare%:*}
      bare=${bare%.}
      if [ "$bare" != "$NORM" ] && [ -n "$bare" ] && [[ $bare =~ $RE_HOST ]]; then
        HINT="use the bare name: $bare"
      fi
      return 1
      ;;
    version)
      [ "$v" = latest ] && return 0
      [[ $v =~ $RE_VERSION ]] && return 0
      [[ "v$v" =~ $RE_VERSION ]] && HINT="use the tag with its v: v$v"
      return 1
      ;;
    secret)
      case "$v" in *[[:space:]]* | *\"* | *\'* | *\$* | *\`* | *\\*) return 1 ;; esac
      ;;
    *) return 1 ;;
  esac
}

# Variables config.ts reads that compose does not pass through from .env (it fixes them or leaves
# them out). Kept in step with scripts/env-catalog-lib.mjs by docs-check.
NOT_PASSED_THROUGH=' API_PORT CONTROL_RATE_LIMIT DATABASE_URL HOST LOGIN_RATE_LIMIT NODE_ENV TRUST_PROXY '

unknown_key() { # unknown_key <KEY>: explains why KEY cannot be used here
  case "$NOT_PASSED_THROUGH" in
    *" $1 "*)
      echo "setup: $1 is not passed through by docker compose, so a line in .env would do nothing." >&2
      echo "       See docs/site/environment-variables.md (\"Settings for unusual setups\")." >&2
      ;;
    *) echo "setup: unknown setting '$1' — 'setup.sh --list' shows every setting." >&2 ;;
  esac
}

# ---- Reading .env (values as compose sees them: the last KEY= line wins) ----
ENV_VALUE=''
env_get() { # env_get <KEY>: sets ENV_VALUE; fails when .env has no active KEY= line
  local line found=1
  [ -f .env ] || return 1
  while IFS= read -r line || [ -n "$line" ]; do
    line=${line%$'\r'}
    case "$line" in "$1="*)
      ENV_VALUE=${line#"$1="}
      found=0
      ;;
    esac
  done <.env
  if [ "$found" -eq 0 ]; then
    case "$ENV_VALUE" in \"*\" | \'*\') ENV_VALUE=${ENV_VALUE:1:${#ENV_VALUE}-2} ;; esac
  fi
  return "$found"
}

env_keys() { # every KEY with an active KEY= line in .env, one per line, in file order
  [ -f .env ] || return 0
  sed -n 's/^\([A-Za-z_][A-Za-z0-9_]*\)=.*/\1/p' .env | awk '!seen[$0]++'
}

restart_hint() {
  if [ -f docker-compose.pull.yml ] && [ ! -f docker-compose.yml ]; then
    echo 'docker compose -f docker-compose.pull.yml up -d'
  else
    echo 'docker compose up -d'
  fi
}

json_str() {
  local s=$1
  s=${s//\\/\\\\}
  s=${s//\"/\\\"}
  s=${s//$'\t'/\\t}
  printf '"%s"' "$s"
}

# ---- --list ----
do_list() {
  local i key type value def in_env rows=() unknown=() k w1=3 w2=4 w3=5 w4=7 sep=''
  [ "$JSON" -eq 0 ] || printf '['
  i=0
  while [ "$i" -lt "${#CAT_KEYS[@]}" ]; do
    key=${CAT_KEYS[$i]}
    type=${CAT_TYPES[$i]}
    in_env=false
    if env_get "$key"; then
      in_env=true
      if [ "$type" = secret ]; then
        if [ -n "$ENV_VALUE" ]; then value=set; else value='not set'; fi
      elif [ -z "$ENV_VALUE" ]; then value='(empty: unset)'; else value=$ENV_VALUE; fi
    else
      value='(not in .env: default applies)'
    fi
    if [ "${CAT_HASDEF[$i]}" -eq 0 ]; then def='(unset)'
    elif [ "$type" = secret ]; then def='(generated)'
    else def=${CAT_DEFS[$i]}; fi
    if [ "$JSON" -eq 1 ]; then
      printf '%s\n  {"key":%s,"type":%s,"value":' "$sep" "$(json_str "$key")" "$(json_str "$type")"
      if [ "$in_env" = true ] && [ "$type" != secret ]; then json_str "$ENV_VALUE"; else printf null; fi
      printf ',"default":'
      if [ "${CAT_HASDEF[$i]}" -eq 1 ] && [ "$type" != secret ]; then json_str "${CAT_DEFS[$i]}"; else printf null; fi
      printf ',"description":%s,"inEnv":%s}' "$(json_str "${CAT_DESC[$i]}")" "$in_env"
      sep=','
    else
      case "$type" in enum\ *) # keep the column narrow: the words go with the description
        rows+=("$key" enum "$value" "$def" "[${type#enum }] ${CAT_DESC1[$i]}")
        type=enum
        ;;
      *) rows+=("$key" "$type" "$value" "$def" "${CAT_DESC1[$i]}") ;;
      esac
      [ "${#key}" -le "$w1" ] || w1=${#key}
      [ "${#type}" -le "$w2" ] || w2=${#type}
      [ "${#value}" -le "$w3" ] || w3=${#value}
      [ "${#def}" -le "$w4" ] || w4=${#def}
    fi
    i=$((i + 1))
  done
  while IFS= read -r k; do
    [ -n "$k" ] || continue
    cat_index "$k" || unknown+=("$k")
  done < <(env_keys)
  if [ "$JSON" -eq 1 ]; then
    for k in ${unknown[@]+"${unknown[@]}"}; do
      printf '%s\n  {"key":%s,"type":null,"value":null,"default":null,"description":"unknown - ignored by Mockbench (typo?)","inEnv":true}' "$sep" "$(json_str "$k")"
      sep=','
    done
    if [ -n "$sep" ]; then printf '\n]\n'; else printf ']\n'; fi
    return 0
  fi
  [ -f .env ] || echo "No .env here yet: run 'bash scripts/setup.sh' to create it. Showing defaults." >&2
  printf "%-${w1}s  %-${w2}s  %-${w3}s  %-${w4}s  %s\n" KEY TYPE VALUE DEFAULT DESCRIPTION
  i=0
  while [ "$i" -lt "${#rows[@]}" ]; do
    printf "%-${w1}s  %-${w2}s  %-${w3}s  %-${w4}s  %s\n" "${rows[@]:$i:5}"
    i=$((i + 5))
  done
  for k in ${unknown[@]+"${unknown[@]}"}; do
    printf "%-${w1}s  unknown - ignored by Mockbench (typo?)\n" "$k"
  done
}

# ---- --get ----
do_get() {
  if ! cat_index "$GET_KEY"; then
    unknown_key "$GET_KEY"
    exit 1
  fi
  if [ "${CAT_TYPES[$IDX]}" = secret ]; then
    echo "setup: $GET_KEY is a secret; secrets are never printed. 'setup.sh --list' shows whether it is set." >&2
    exit 2
  fi
  if env_get "$GET_KEY"; then printf '%s\n' "$ENV_VALUE"; else printf '%s\n' "${CAT_DEFS[$IDX]}"; fi
}

# ---- --set ----
do_set() {
  local item key value type bad=0 keys=() values=() i line n lines=() eol='' target ending last_nl=1
  if [ ! -f .env ]; then
    echo "setup: there is no .env in $(pwd) yet. Run setup.sh with no options first to create it." >&2
    exit 1
  fi
  for item in "${SET_ITEMS[@]}"; do
    if [[ ! $item =~ ^([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]]; then
      echo "setup: '$item' is not KEY=VALUE." >&2
      bad=1
      continue
    fi
    key=${BASH_REMATCH[1]}
    value=${BASH_REMATCH[2]}
    if ! cat_index "$key"; then
      unknown_key "$key"
      bad=1
      continue
    fi
    type=${CAT_TYPES[$IDX]}
    if ! check_value "$type" "$value"; then
      if [ -z "$value" ]; then
        echo "setup: $key cannot be empty: it accepts $(accepts_of "$type")." >&2
      elif [ "$type" = secret ]; then
        echo "setup: the value given for $key is not accepted: it takes $(accepts_of "$type")." >&2
      else
        echo "setup: $key=$value is not accepted: it takes $(accepts_of "$type")." >&2
      fi
      [ -z "$HINT" ] || echo "       Hint: $HINT" >&2
      bad=1
      continue
    fi
    keys+=("$key")
    values+=("$NORM")
  done
  if [ "$bad" -ne 0 ]; then
    echo "setup: nothing was written." >&2
    exit 2
  fi

  # Read .env keeping every byte: a trailing \r stays part of its line.
  while IFS= read -r line || [ -n "$line" ]; do lines+=("$line"); done <.env
  [ -z "$(tail -c 1 .env)" ] || last_nl=0
  case "${lines[0]-}" in *$'\r') eol=$'\r' ;; esac
  i=0
  while [ "$i" -lt "${#keys[@]}" ]; do
    key=${keys[$i]}
    target=-1
    n=0
    while [ "$n" -lt "${#lines[@]}" ]; do # the last active KEY= line, else the first "# KEY="
      case "${lines[$n]}" in
        "$key="*) target=$n ;;
        "# $key="* | "#$key="*) [ "$target" -ne -1 ] || target=$((-2 - n)) ;;
      esac
      n=$((n + 1))
    done
    [ "$target" -ge -1 ] || target=$((-2 - target))
    if [ "$target" -ge 0 ]; then
      ending=''
      case "${lines[$target]}" in *$'\r') ending=$'\r' ;; esac
      lines[$target]="$key=${values[$i]}$ending"
    else
      # An old last line without a newline gains one (in the file's style) before the new line.
      if [ "$last_nl" -eq 0 ] && [ "${#lines[@]}" -gt 0 ]; then
        lines[${#lines[@]} - 1]+=$eol
      fi
      lines+=("$key=${values[$i]}$eol")
      last_nl=1
    fi
    i=$((i + 1))
  done

  local tmp
  tmp=$(umask 077 && mktemp .env.XXXXXX)
  n=0
  {
    while [ "$n" -lt "${#lines[@]}" ]; do
      if [ "$n" -eq $((${#lines[@]} - 1)) ] && [ "$last_nl" -eq 0 ]; then
        printf '%s' "${lines[$n]}"
      else
        printf '%s\n' "${lines[$n]}"
      fi
      n=$((n + 1))
    done
  } >"$tmp"
  mv -f "$tmp" .env

  i=0
  while [ "$i" -lt "${#keys[@]}" ]; do
    key=${keys[$i]}
    cat_index "$key"
    if [ "${CAT_TYPES[$IDX]}" = secret ]; then echo "Set $key (value not printed)."
    else echo "Set $key=${values[$i]}"; fi
    case "$key" in
      SESSION_SECRET) echo "setup: warning — a new SESSION_SECRET signs everyone out of every device." >&2 ;;
      POSTGRES_PASSWORD)
        echo "setup: warning — POSTGRES_PASSWORD applies only to a new database volume; the existing" >&2
        echo "       database keeps its old password, so the api will fail to connect." >&2
        ;;
    esac
    i=$((i + 1))
  done
  echo "Apply it by restarting Mockbench: $(restart_hint)"
}

case "$MODE" in
  list)
    do_list
    exit 0
    ;;
  get)
    do_get
    exit 0
    ;;
  set)
    do_set
    exit 0
    ;;
esac

# ---- First run: write .env from .env.example ----
[ -t 0 ] || [ "${MOCKBENCH_SETUP_INTERACTIVE:-}" = 1 ] || DEFAULTS=1

if [ -e .env ] && [ "$FORCE" -eq 0 ]; then
  echo "setup: .env already exists, leaving it untouched."
  echo "       Change one setting with --set KEY=VALUE (--list shows them all),"
  echo "       or re-run with --force to replace the whole file."
  exit 0
fi

if [ -e .env ]; then
  # Postgres reads POSTGRES_PASSWORD only when it initialises its volume, so a new password in .env
  # does not reach a database that already exists: the api would then fail to authenticate.
  echo "setup: --force replaces .env, including the database password."
  echo "       An existing database keeps its old password, so if you have already started"
  echo "       Mockbench, either keep POSTGRES_PASSWORD as it is or remove the volume with"
  echo "       'docker compose down -v' (which deletes your projects)."
  echo
fi

# A secret goes into .env, which Docker Compose parses: '$' would start an interpolation and '#' a
# comment, so keep typed values to characters that survive that file format intact.
SAFE='^[A-Za-z0-9_.:@+-]+$'

abort_eof() { # stdin closed mid-question: never loop on an answer that cannot arrive
  echo >&2
  echo "setup: input ended before the questions were answered — .env was not written." >&2
  echo "       For an unattended setup run: bash scripts/setup.sh --defaults" >&2
  exit 1
}

# `read` also reports failure when it accepts a last line with no trailing newline, so an empty
# value is what distinguishes a real end-of-input from that case.
read_line() { # read_line <varname>
  read -r "$1" || [ -n "${!1}" ] || abort_eof
}

generate() { # 32 random bytes as hex, without assuming openssl is installed
  openssl rand -hex 32 2>/dev/null && return 0
  head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'
  echo
}

detect_hostname() { # this machine's name as <name>.local, lowercased; empty if it has none
  local name=''
  name=$(hostname 2>/dev/null || uname -n 2>/dev/null || true)
  name=$(printf '%s' "$name" | cut -d. -f1 | tr '[:upper:]' '[:lower:]')
  if printf '%s' "$name" | grep -Eq '^[a-z0-9]([a-z0-9-]*[a-z0-9])?$'; then
    printf '%s.local' "$name"
  fi
}

port_in_use() { # best effort: quiet and never fatal when no tool is available
  { command -v ss >/dev/null 2>&1 && ss -ltn 2>/dev/null | grep -q ":$1 "; } ||
    { command -v netstat >/dev/null 2>&1 && netstat -an 2>/dev/null | grep -Eq "[.:]$1[^0-9].*LISTEN"; }
}

ask_secret() { # ask_secret <KEY>  -> echoes a generated or typed value
  local prompt value=''
  prompt="$1: $(desc_of "$1")"
  while :; do
    printf '%s\n  [Enter] generates a strong random value: ' "$prompt" >&2
    read -rs value || [ -n "$value" ] || abort_eof
    printf '\n' >&2
    if [ -z "$value" ]; then
      generate
      return 0
    fi
    if [ "${#value}" -lt 16 ]; then
      printf '  Too short (%s characters, need at least 16). Try again.\n' "${#value}" >&2
      continue
    fi
    if ! printf '%s' "$value" | grep -Eq "$SAFE"; then
      printf '  Use only letters, digits and _ . : @ + - (a $ or # breaks the .env file).\n' >&2
      continue
    fi
    printf '%s\n' "$value"
    return 0
  done
}

PORT_DEFAULT=$(default_of PORT)
PORT_DEFAULT=${PORT_DEFAULT:-8080}
PORT_VALUE="$PORT_DEFAULT"
SESSION_VALUE=''
PG_VALUE=''
HOSTNAME_DEFAULT=$(detect_hostname)
HOSTNAME_VALUE="$HOSTNAME_DEFAULT"

if [ "$DEFAULTS" -eq 1 ]; then
  SESSION_VALUE=$(generate)
  PG_VALUE=$(generate)
  if port_in_use "$PORT_VALUE"; then
    echo "setup: warning — port $PORT_VALUE is already in use on this machine."
    echo "       Change it before starting: bash scripts/setup.sh --set PORT=<free port>"
  fi
else
  echo
  echo "Mockbench setup — four questions, then you are done."
  echo

  # 1. port
  while :; do
    printf 'PORT: %s\n  [Enter] keeps %s: ' "$(desc_of PORT)" "$PORT_DEFAULT"
    reply=''
    read_line reply
    reply=${reply:-$PORT_DEFAULT}
    if ! check_value port "$reply"; then
      echo "  Not a port number ($(accepts_of port)). Try again."
      continue
    fi
    if port_in_use "$reply"; then
      printf '  Port %s looks busy. Use it anyway? [y/N]: ' "$reply"
      yes=''
      read_line yes
      case "$yes" in [Yy]*) ;; *) continue ;; esac
    fi
    PORT_VALUE="$reply"
    break
  done
  echo

  # 2. session secret
  SESSION_VALUE=$(ask_secret SESSION_SECRET)

  # 3. database password
  PG_VALUE=$(ask_secret POSTGRES_PASSWORD)
  echo

  # 4. stable name (ADR 0023 §11): agent configs that use it survive the LAN IP changing
  while :; do
    printf 'MOCKBENCH_HOSTNAME: %s\n' "$(desc_of MOCKBENCH_HOSTNAME)"
    if [ -n "$HOSTNAME_DEFAULT" ]; then
      printf '  No http:// or port; "none" skips it. [Enter] keeps %s: ' "$HOSTNAME_DEFAULT"
    else
      printf '  No http:// or port. [Enter] skips it: '
    fi
    reply=''
    read_line reply
    reply=$(lower "${reply:-$HOSTNAME_DEFAULT}")
    case "$reply" in none) reply='' ;; esac
    if ! check_value hostname "$reply"; then
      echo "  Not accepted: $(accepts_of hostname).${HINT:+ $HINT?} Try again."
      continue
    fi
    HOSTNAME_VALUE="$NORM"
    break
  done
fi

# Rewrite .env.example line by line. A shell loop (rather than sed) keeps every character of the
# values intact, whatever the user typed.
umask 077
while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in
    PORT=*) printf 'PORT=%s\n' "$PORT_VALUE" ;;
    SESSION_SECRET=*) printf 'SESSION_SECRET=%s\n' "$SESSION_VALUE" ;;
    POSTGRES_PASSWORD=*) printf 'POSTGRES_PASSWORD=%s\n' "$PG_VALUE" ;;
    '# MOCKBENCH_HOSTNAME='* | MOCKBENCH_HOSTNAME=*)
      if [ -n "$HOSTNAME_VALUE" ]; then
        printf 'MOCKBENCH_HOSTNAME=%s\n' "$HOSTNAME_VALUE"
      else
        printf '%s\n' "$line"
      fi
      ;;
    *) printf '%s\n' "$line" ;;
  esac
done <.env.example >.env

echo
echo "Wrote .env (port $PORT_VALUE, generated or entered secrets, not printed here)."
echo
echo "Start Mockbench:"
echo "  docker compose up"
echo
echo "Then open http://localhost:$PORT_VALUE and register — the first account owns the workspace."
if [ -n "$HOSTNAME_VALUE" ]; then
  echo "Teammates can reach it at http://$HOSTNAME_VALUE:$PORT_VALUE (MOCKBENCH_HOSTNAME in .env)."
fi
echo "Later, change one setting with: bash scripts/setup.sh --set KEY=VALUE (--list shows them all)."
