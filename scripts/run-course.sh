#!/bin/sh
set -eu

workspace=${1:?Missing workspace}
tester_repo=${2:?Missing tester}
profile=${3:?Missing profile}
port=${4-}
cases=${5:?Missing test cases}
shift 5
# shellcheck source=scripts/course-tools.sh
command -v course_path >/dev/null 2>&1 || . "$(dirname -- "$0")/course-tools.sh"

for name in "$tester_repo" "$profile"; do
  case "$name" in *[!a-z0-9-]*|[-]*|*[-]) printf 'Invalid tester or workspace name: %s\n' "$name" >&2; exit 1 ;; esac
done
workspace=$(CDPATH='' cd -- "$workspace" && pwd)
course_path "$workspace"
course_activate "$workspace" "${profile##*-}"
check_runtimes go "$@"
export GOTOOLCHAIN=auto
export CLICOLOR_FORCE="${CLICOLOR_FORCE:-1}"
export FORCE_COLOR="${FORCE_COLOR:-1}"
export CARGO_TERM_COLOR="${CARGO_TERM_COLOR:-always}"
if [ ! -t 2 ]; then
  # Propagate through the tester to the starter's own Cargo invocation.
  export CARGO_TERM_PROGRESS_WHEN=never
fi

upstream=${OPENCRAFTER_UPSTREAM_DIR:-"$workspace/upstream"}
export TESTER_DIR="$upstream/$tester_repo"
export CODECRAFTERS_REPOSITORY_DIR="$workspace/$profile"
export CODECRAFTERS_TEST_CASES_JSON="$cases"
if [ ! -f "$TESTER_DIR/go.mod" ] || [ ! -f "$TESTER_DIR/cmd/tester/main.go" ]; then
  printf 'Missing standard Go tester in %s. Download this workspace first.\n' "$TESTER_DIR" >&2
  exit 1
fi
if [ -n "${OPENCRAFTER_TESTER_REVISION:-}" ] &&
  { [ ! -e "$TESTER_DIR/.git" ] ||
    [ "$(git -C "$TESTER_DIR" rev-parse HEAD)" != "$OPENCRAFTER_TESTER_REVISION" ] ||
    ! git -C "$TESTER_DIR" diff --quiet HEAD --; }; then
  printf 'Tester checkout %s differs from the pinned source.\n' "$TESTER_DIR" >&2
  exit 1
fi
if [ -L "$CODECRAFTERS_REPOSITORY_DIR" ] || [ ! -x "$CODECRAFTERS_REPOSITORY_DIR/your_program.sh" ]; then
  printf 'Missing executable launcher in %s. Download or restore this workspace first.\n' "$CODECRAFTERS_REPOSITORY_DIR" >&2
  exit 1
fi
if [ -n "$port" ]; then
  case "$port" in *[!0-9]*) printf 'Invalid tester port: %s\n' "$port" >&2; exit 1 ;; esac
  port_state=
  if command -v lsof >/dev/null 2>&1; then
    port_state=$(lsof -nP -iTCP:"$port" -sTCP:LISTEN -F p) || port_state=
  elif command -v ss >/dev/null 2>&1; then
    port_state=$(ss -H -ltn "sport = :$port") || port_state=
  fi
  if [ -n "$port_state" ] || nc -z -w 1 localhost "$port" >/dev/null 2>&1; then
    printf 'Port %s is already in use. Stop the listener and try again.\n' "$port" >&2
    exit 1
  fi
fi

mkdir -p "$workspace/.build"
# Keep transient binaries and overlays private to this invocation.
work=$(mktemp -d "$workspace/.build/tester.XXXXXX")
trap 'rm -rf "$work"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
tester="$work/tester"
printf 'Building %s…\n' "$tester_repo"
(
  cd "$TESTER_DIR"
  case "$tester_repo" in
    shell-tester|grep-tester)
      overlay=$(mktemp -d /tmp/opencrafter-tester-overlay.XXXXXX)
      trap 'rm -rf "$overlay"' EXIT
      if [ "$tester_repo" = shell-tester ]; then
        # Pass paths as separate arguments even when the workspace contains spaces.
        source_file=internal/custom_executable/build/utils.go
        if ! grep -qF 'exec.Command("sh", "-c", command)' "$source_file" ||
          ! grep -qF 'command := fmt.Sprintf("cp %s %s",' "$source_file"; then
          printf 'Shell tester layout changed at %s. The local fixture adapter needs review.\n' "$source_file" >&2
          exit 1
        fi
        sed -e '/command := fmt.Sprintf("cp %s %s",/d' \
          -e 's/exec.Command("sh", "-c", command)/exec.Command("cp", path.Join(os.Getenv("TESTER_DIR"), "built_executables", executableName), outputPath)/' \
          "$source_file" > "$overlay/utils.go"
        grep -qF 'exec.Command("cp", path.Join' "$overlay/utils.go"
      else
        # Keep the tester's grep guard private to the test process.
        source_file=internal/utils/utils_sys.go
        if ! grep -qF 'func RelocateSystemGrep(harness *test_case_harness.TestCaseHarness)' "$source_file"; then
          printf 'grep tester layout changed at %s. The local grep guard needs review.\n' "$source_file" >&2
          exit 1
        fi
        cat > "$overlay/utils.go" <<'GO'
package utils

import (
    "os"
    "path/filepath"

    "github.com/codecrafters-io/tester-utils/test_case_harness"
)

func RelocateSystemGrep(harness *test_case_harness.TestCaseHarness) {
    dir, err := os.MkdirTemp("", "opencrafter-grep-path-")
    if err != nil { panic(err) }
    previous := os.Getenv("PATH")
    harness.RegisterTeardownFunc(func() {
        _ = os.Setenv("PATH", previous)
        _ = os.RemoveAll(dir)
    })
    guard := []byte("#!/bin/sh\nprintf '%s\\n' 'System grep is unavailable during challenge tests.' >&2\nexit 2\n")
    if err := os.WriteFile(filepath.Join(dir, "grep"), guard, 0700); err != nil { panic(err) }
    if err := os.Setenv("PATH", dir + string(os.PathListSeparator) + previous); err != nil { panic(err) }
}
GO
      fi
      printf '{"Replace":{"%s":"%s/utils.go"}}\n' "$source_file" "$overlay" > "$overlay/overlay.json"
      go build -mod=readonly -overlay "$overlay/overlay.json" -o "$tester" ./cmd/tester
      ;;
    *) go build -mod=readonly -o "$tester" ./cmd/tester ;;
  esac
)
cd "$CODECRAFTERS_REPOSITORY_DIR"
prepare_dependencies "$profile"
case "$profile" in
  *-rust)
    # Warm the official build target before the tester starts timing the launcher.
    target="/tmp/codecrafters-build-$profile"
    if [ "$profile" = shell-rust ]; then
      target="$workspace/.build/shell-rust-target"
      export OPENCRAFTER_SHELL_RUST_BIN="$target/release/codecrafters-shell"
    fi
    if [ -f Cargo.toml ]; then
      if [ -f Cargo.lock ]; then
        cargo build --release --locked --target-dir="$target" --manifest-path Cargo.toml
      else
        cargo build --release --target-dir="$target" --manifest-path Cargo.toml
      fi
    fi
    ;;
esac
"$tester"
