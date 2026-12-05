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
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:/usr/local/go/bin"
mkdir -p "$workspace"
workspace=$(CDPATH='' cd -- "$workspace" && pwd)
mkdir -p "$workspace/upstream" "$workspace/.tools"
work=$(mktemp -d "$workspace/.setup-course.XXXXXX")
trap 'rm -rf "$work"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

clone_pinned() {
  repo=$1
  revision=$2
  target="$workspace/upstream/$repo"
  if [ ! -e "$target" ]; then
    remote="git@github.com:codecrafters-io/$repo.git"
    printf 'Cloning %s over SSH…\n' "$repo"
    if git clone -h 2>&1 | grep -q -- --revision; then
      git clone --depth 1 --revision="$revision" "$remote" "$work/$repo"
    else
      git clone --filter=blob:none --no-checkout "$remote" "$work/$repo"
      git -C "$work/$repo" checkout --detach "$revision"
    fi
    mv "$work/$repo" "$target"
  fi
  if [ "$(git -C "$target" rev-parse HEAD)" != "$revision" ]; then
    printf '%s is at a different revision. Expected %s.\n' "$target" "$revision" >&2
    exit 1
  fi
}

# Keep setup noninteractive in a desktop app. SSH uses the user's SSH agent and known_hosts.
export GIT_SSH_COMMAND="${GIT_SSH_COMMAND:-ssh -o BatchMode=yes -o ConnectTimeout=15}"
if [ "$language" = python ] && ! command -v uv >/dev/null 2>&1; then
  printf '%s\n' 'Python starters require uv. Install it and retry (brew install uv).' >&2
  exit 1
fi
if [ "$language" = javascript ] && ! command -v node >/dev/null 2>&1; then
  printf '%s\n' 'JavaScript starters require Node.js in PATH.' >&2
  exit 1
fi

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
    *) printf 'This release supports macOS on Apple Silicon and Intel.\n' >&2; exit 1 ;;
  esac
  printf 'Installing Go 1.27.4 in the workspace…\n'
  curl --fail --silent --show-error --location --retry 2 --connect-timeout 15 \
    "https://go.dev/dl/go1.27.4.$platform.tar.gz" -o "$work/go.tar.gz"
  printf '%s  %s\n' "$checksum" "$work/go.tar.gz" | shasum -a 256 -c
  tar -xzf "$work/go.tar.gz" -C "$work"
  mv "$work/go" "$workspace/.tools/go"
fi

if [ ! -e "$workspace/$profile" ]; then
  mkdir "$work/starter"
  cp -Rp "$workspace/upstream/$repository/compiled_starters/$language/." "$work/starter/"
  if [ "$language" = python ]; then
    uv python install "$(cat "$work/starter/.python-version")"
  fi
  mv "$work/starter" "$workspace/$profile"
fi
test -f "$workspace/$profile/$entry"
test -x "$workspace/$profile/your_program.sh"
printf '%s workspace ready.\n' "$profile"
