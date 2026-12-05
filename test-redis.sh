#!/bin/sh
set -eu

project_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
exec node "$project_dir/scripts/test-course.mjs" redis go "${1:-jm1}"
