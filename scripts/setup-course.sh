#!/bin/sh
set -eu

workspace=${1:?Missing workspace}
repository=${2:?Missing course repository}
revision=${3:?Missing course revision}
tester=${4:?Missing tester repository}
tester_revision=${5:?Missing tester revision}
profile=${6:?Missing profile}
language=${7:?Missing language}
entry=${8:?Missing entry point}
shift 8

# shellcheck source=scripts/course-tools.sh
command -v course_path >/dev/null 2>&1 || . "$(dirname -- "$0")/course-tools.sh"

for name in "$repository" "$tester" "$profile" "$language"; do
  case "$name" in *[!a-z0-9-]*|[-]*|*[-]) printf 'Invalid course component: %s\n' "$name" >&2; exit 1 ;; esac
done
for pin in "$revision" "$tester_revision"; do
  case "$pin" in *[!0-9a-f]*) printf 'Invalid Git revision: %s\n' "$pin" >&2; exit 1 ;; esac
  test "${#pin}" -eq 40 || { printf 'Git revision must contain 40 hex digits.\n' >&2; exit 1; }
done
case "/$entry/" in *[!a-zA-Z0-9_./-]*|*'/../'*|*'/./'*|*'//'*) printf 'Invalid starter entry: %s\n' "$entry" >&2; exit 1 ;; esac

course_path "$workspace"
check_runtimes git curl tar

mkdir -p "$workspace"
workspace=$(CDPATH='' cd -- "$workspace" && pwd)
upstream=${AUTOCRAFTER_UPSTREAM_DIR:-"$workspace/upstream"}
mkdir -p "$upstream" "$workspace/.tools"
work=$(mktemp -d "$workspace/.setup-course.XXXXXX")
trap 'rm -rf "$work"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

clone_pinned() (
  repo=$1
  commit=$2
  target="$upstream/$repo"
  if [ ! -e "$target" ] && [ ! -L "$target" ]; then
    remote="git@github.com:codecrafters-io/$repo.git"
    checkout="$work/$repo"
    printf 'Fetching %s at %.12s over SSH…\n' "$repo" "$commit"
    # Fetch only the selected commit, including with the Git shipped by macOS.
    git init -q "$checkout"
    git -C "$checkout" remote add origin "$remote"
    if ! git -C "$checkout" fetch --depth 1 --no-tags origin "$commit"; then
      printf 'Could not fetch %s. Check GitHub SSH access and retry.\n' "$repo" >&2
      exit 1
    fi
    git -C "$checkout" checkout --detach -q FETCH_HEAD
    if [ "$(git -C "$checkout" rev-parse HEAD)" != "$commit" ]; then
      printf 'Git returned the wrong revision for %s.\n' "$repo" >&2
      exit 1
    fi
    mv "$checkout" "$target"
  fi
  if [ -L "$target" ] || [ ! -e "$target/.git" ] ||
    [ "$(git -C "$target" rev-parse HEAD)" != "$commit" ]; then
    printf 'Invalid checkout at %s. Expected revision %s.\n' "$target" "$commit" >&2
    exit 1
  fi
)

# Keep setup noninteractive in a desktop app. SSH uses the user's SSH agent and known_hosts.
export GIT_SSH_COMMAND="${GIT_SSH_COMMAND:-ssh -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=3}"
clone_pinned "$repository" "$revision"
clone_pinned "$tester" "$tester_revision"

if [ ! -x "$workspace/.tools/go/bin/go" ]; then
  if [ -e "$workspace/.tools/go" ]; then
    printf 'Incomplete Go installation at %s/.tools/go\n' "$workspace" >&2
    exit 1
  fi
  case "$(uname -s):$(uname -m)" in
    Darwin:arm64) platform=darwin-arm64; checksum=91a44a2b8a716600ad94a4f143e156116620db8828086a6e3602291be9bd0bb4 ;;
    Darwin:x86_64) platform=darwin-amd64; checksum=2b799377704ef12db39bd254995d5c348c9cc8d86562ca817724390e56c38f43 ;;
    Linux:x86_64) platform=linux-amd64; checksum=7226736c2339719cda28fbf3a54d71aa63bcefe376e98cef00034268dab24840 ;;
    Linux:aarch64|Linux:arm64) platform=linux-arm64; checksum=3392582988a273a87ab5043ee1b2c9c17a2c3c00580bf9326c47a2e0aaaeac92 ;;
    *) printf 'No verified Go toolchain archive for %s/%s.\n' "$(uname -s)" "$(uname -m)" >&2; exit 1 ;;
  esac
  printf 'Installing Go 1.27.4 in the workspace…\n'
  curl -q --fail --silent --show-error --location --proto =https --proto-redir =https --retry 2 --connect-timeout 15 --max-time 180 \
    "https://go.dev/dl/go1.27.4.$platform.tar.gz" -o "$work/go.tar.gz"
  case "$platform" in
    darwin-*)
      check_runtimes shasum
      printf '%s  %s\n' "$checksum" "$work/go.tar.gz" | shasum -a 256 -c
      ;;
    linux-*)
      check_runtimes sha256sum
      printf '%s  %s\n' "$checksum" "$work/go.tar.gz" | sha256sum -c -
      ;;
  esac
  tar -xzf "$work/go.tar.gz" -C "$work"
  mv "$work/go" "$workspace/.tools/go"
fi

starter="$upstream/$repository/compiled_starters/$language"
submission="$workspace/$profile"
if [ ! -f "$upstream/$tester/go.mod" ] || [ ! -f "$upstream/$tester/cmd/tester/main.go" ]; then
  printf '%s does not have the expected cmd/tester Go entry point.\n' "$tester" >&2
  exit 1
fi
if [ -L "$submission" ]; then
  printf 'Expected a workspace folder at %s.\n' "$submission" >&2
  exit 1
fi
if [ ! -e "$submission" ]; then
  if [ ! -f "$starter/$entry" ] || [ ! -x "$starter/your_program.sh" ]; then
    printf 'Starter %s is missing %s or its executable launcher.\n' "$language" "$entry" >&2
    exit 1
  fi
  mkdir "$work/starter"
  cp -Rp "$starter/." "$work/starter/"
  case "$profile" in
    shell-rust)
      # The Shell tester reads build stderr as terminal output. Use the tested
      # binary when available and keep the original launcher for manual runs.
      launcher="$work/starter/your_program.sh"
      {
        head -n 1 "$launcher"
        cat <<'STARTER'
if [ -n "${AUTOCRAFTER_SHELL_RUST_BIN:-}" ]; then
  exec "$AUTOCRAFTER_SHELL_RUST_BIN" "$@"
fi
STARTER
        tail -n +2 "$launcher"
      } > "$work/shell-rust-launcher"
      cat "$work/shell-rust-launcher" > "$launcher"
      ;;
    git-python|grep-python)
      # Load Python from the starter even when the tester changes working directory.
      cat > "$work/starter/your_program.sh" <<'STARTER'
#!/bin/sh
set -eu
script_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
export PYTHONPATH="$script_dir"
exec uv run --project "$script_dir" --quiet -m app.main "$@"
STARTER
      ;;
  esac
  mv "$work/starter" "$submission"
fi
if [ ! -f "$submission/$entry" ] || [ ! -x "$submission/your_program.sh" ]; then
  printf 'Existing workspace %s is missing %s or its executable launcher.\n' "$submission" "$entry" >&2
  exit 1
fi
course_activate "$workspace" "$language"
if ! check_runtimes "$@"; then
  printf 'The starter is available. Install the tools listed above before running tests.\n'
fi
printf '%s workspace ready.\n' "$profile"
