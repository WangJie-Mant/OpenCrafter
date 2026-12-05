#!/bin/sh
set -eu

workspace=${1:?Missing workspace}
tester_repo=${2:?Missing tester}
profile=${3:?Missing profile}
port=${4:?Missing port}
cases=${5:?Missing test cases}
export PATH="$workspace/.tools/go/bin:$PATH:/opt/homebrew/bin:/usr/local/bin:/usr/local/go/bin"
export GOTOOLCHAIN=local

tester="$workspace/.build/$tester_repo"
mkdir -p "$workspace/.build"
printf 'Building %s…\n' "$tester_repo"
(
  cd "$workspace/upstream/$tester_repo"
  go build -o "$tester" ./cmd/tester
)
port_state=$(lsof -nP -iTCP:"$port" -sTCP:LISTEN -F p) || port_state=
if [ -n "$port_state" ] || nc -z -w 1 localhost "$port" >/dev/null 2>&1; then
  printf 'Port %s is already in use. Stop the listener and try again.\n' "$port" >&2
  exit 1
fi

export CODECRAFTERS_REPOSITORY_DIR="$workspace/$profile"
export CODECRAFTERS_TEST_CASES_JSON="$cases"
# Python starters resolve app.main relative to the submission directory.
cd "$CODECRAFTERS_REPOSITORY_DIR"
exec "$tester"
