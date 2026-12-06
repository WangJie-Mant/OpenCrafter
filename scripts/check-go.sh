#!/bin/sh
set -eu

project_dir=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
if [ -x "$project_dir/courses/.tools/go/bin/go" ]; then
  export PATH="$project_dir/courses/.tools/go/bin:$PATH"
fi
export GOTOOLCHAIN=local

cd "$project_dir/go-learning"
unformatted=$(gofmt -l .)
if [ -n "$unformatted" ]; then
  printf 'Go files needing gofmt:\n%s\n' "$unformatted" >&2
  exit 1
fi

go vet ./...
