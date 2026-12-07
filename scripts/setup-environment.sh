#!/bin/sh
set -eu

workspace=${1:?Missing workspace}
profile=${2:?Missing profile}
language=${3:?Missing language}
server=${4:?Missing server command}
adapter=${5-}
runtime_list=${6-}
shift 6

# shellcheck source=scripts/course-tools.sh
command -v course_path >/dev/null 2>&1 || . "$(dirname -- "$0")/course-tools.sh"
workspace=$(CDPATH='' cd -- "$workspace" && pwd)
course_path "$workspace"
env_dir=$(course_env_dir "$workspace" "$language")
bin="$env_dir/bin"
mkdir -p "$bin" "$workspace/.tools/bin"
work=$(mktemp -d "$env_dir/setup.XXXXXX")
trap 'rm -rf "$work"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

fetch() {
  curl -q --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
    --connect-timeout 15 --max-time 300 --retry 2 "$1" -o "$2"
}

verify() {
  if command -v sha256sum >/dev/null 2>&1; then
    actual=$(sha256sum "$2" | awk 'NR == 1 { print $1 }' | tr '[:upper:]' '[:lower:]')
  else
    actual=$(shasum -a 256 "$2" | awk 'NR == 1 { print $1 }' | tr '[:upper:]' '[:lower:]')
  fi
  expected=$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')
  if [ "$actual" != "$expected" ]; then
    printf 'Checksum mismatch for %s.\n' "$2" >&2
    return 1
  fi
}

install_mise() {
  [ ! -x "$workspace/.tools/bin/mise" ] || return 0
  case "$(uname -s):$(uname -m)" in
    Darwin:arm64) platform=macos-arm64; digest=744ae45f9b7c2a443adfa61df48397930e88b13c541834b7bd22ca31d4dfcfcd ;;
    Darwin:x86_64) platform=macos-x64; digest=3bf65cfdb543f69685afde3ae9ccd0b819b8f5ea5d12c67c73487bf2a1b16bf4 ;;
    Linux:arm64|Linux:aarch64) platform=linux-arm64; digest=8760841cdbf964ecf9902a50c94716c77185a99af7f8eb55c9c51ec73ecd8880 ;;
    Linux:x86_64) platform=linux-x64; digest=2fc793020b442d08163603400236b2c693f8cede810c7e432fc77220e6c9e8a1 ;;
    *) printf 'No managed toolchain binary for %s.\n' "$(uname -sm)" >&2; return 1 ;;
  esac
  version=v2026.10.4
  fetch "https://github.com/jdx/mise/releases/download/$version/mise-$version-$platform.tar.gz" "$work/mise.tar.gz"
  verify "$digest" "$work/mise.tar.gz"
  tar -xzf "$work/mise.tar.gz" -C "$work" mise/bin/mise
  chmod 755 "$work/mise/bin/mise"
  mv "$work/mise/bin/mise" "$workspace/.tools/bin/mise"
}

install_vcpkg() {
  if [ -n "${VCPKG_ROOT:-}" ] && [ -f "$VCPKG_ROOT/scripts/buildsystems/vcpkg.cmake" ]; then return 0; fi
  checkout="$work/vcpkg"
  pin=74e6536215718009aae747d86d84b78376bf9e09
  git init -q "$checkout"
  GIT_SSH_COMMAND="${GIT_SSH_COMMAND:-ssh -o BatchMode=yes -o ConnectTimeout=15}" \
    git -C "$checkout" fetch --depth 1 --no-tags git@github.com:microsoft/vcpkg.git "$pin"
  git -C "$checkout" checkout -q --detach FETCH_HEAD
  [ "$(git -C "$checkout" rev-parse HEAD)" = "$pin" ]
  "$checkout/bootstrap-vcpkg.sh" -disableMetrics
  mv "$checkout" "$workspace/.tools/vcpkg"
}

install_composer() {
  if command -v composer >/dev/null 2>&1; then return 0; fi
  url=https://getcomposer.org/download/latest-stable/composer.phar
  fetch "$url" "$work/composer"
  fetch "$url.sha256sum" "$work/composer.sha256sum"
  digest=$(awk 'NR == 1 { print $1 }' "$work/composer.sha256sum")
  verify "$digest" "$work/composer"
  chmod 755 "$work/composer"
  mv "$work/composer" "$bin/composer"
}

install_ada() {
  case "$(uname -s):$(uname -m)" in
    Darwin:arm64)
      alr_platform=aarch64-macos; als_platform=darwin-arm64
      alr_digest=2c4867bfff3b95ecd9d846df460a52983d2b0072808b341f8fa5d82494fb309e
      als_digest=9f4a49446613fe196c661c63c3235db9633b027f976eaad6489ef042b305daec ;;
    Darwin:x86_64)
      alr_platform=x86_64-macos; als_platform=darwin-x64
      alr_digest=d3e16cdfaf0cfb2da62853b79b62910189fdca9d5fddc5c3ac5974ffc7d9544b
      als_digest=0eace238e9f88358bcc1dc2156fbb8c3311dc0b937ce20ae73d7e8c9337e62e3 ;;
    Linux:aarch64|Linux:arm64)
      alr_platform=aarch64-linux; als_platform=linux-arm64
      alr_digest=d76c93ad3dc631826144e10bdabc6b3bf98783805bebfd5e4a0e852dd524d812
      als_digest=00f1882bda7bb3c4b1d594643f597d508cd788337a0314065d00a0abe5eacba6 ;;
    Linux:x86_64)
      alr_platform=x86_64-linux; als_platform=linux-x64
      alr_digest=09c66bcd8c35dd4b97b72c3d9b76e44caa6964a2db35aba069f396f00f1f64c7
      als_digest=9715f019b1939c181829359367359cd295f0a4e9615d6fea080705972e220a70 ;;
    *) printf 'No packaged Alire and Ada language server for %s.\n' "$(uname -sm)" >&2; return 1 ;;
  esac
  if ! command -v alr >/dev/null 2>&1; then
    check_runtimes unzip
    fetch "https://github.com/alire-project/alire/releases/download/v2.1.1/alr-2.1.1-bin-$alr_platform.zip" "$work/alr.zip"
    verify "$alr_digest" "$work/alr.zip"
    unzip -oq "$work/alr.zip" -d "$work/alire"
    alr_binary=$(find "$work/alire" -type f -name alr -print | head -n 1)
    [ -n "$alr_binary" ]
    chmod 755 "$alr_binary"
    mv "$alr_binary" "$bin/alr"
  fi
  if ! find_course_server ada_language_server >/dev/null 2>&1; then
    release=2027.0.202610121
    fetch "https://github.com/AdaCore/ada_language_server/releases/download/$release/als-$release-$als_platform.tar.gz" "$work/als.tar.gz"
    verify "$als_digest" "$work/als.tar.gz"
    mkdir "$work/als"
    tar -xzf "$work/als.tar.gz" -C "$work/als"
    als_binary=$(find "$work/als" -type f -name ada_language_server -print | head -n 1)
    [ -n "$als_binary" ]
    chmod 755 "$als_binary"
    mv "$als_binary" "$bin/ada_language_server"
  fi
  mkdir -p "$env_dir/alire"
  if [ ! -f "$env_dir/alire/toolchain-ready" ]; then
    ALIRE_SETTINGS_DIR="$env_dir/alire" alr -n toolchain --select gnat_native gprbuild
    touch "$env_dir/alire/toolchain-ready"
  fi
}

install_server() {
  find_course_server "$server" >/dev/null 2>&1 && return 0
  case "$adapter" in
    go) GOBIN="$bin" go install golang.org/x/tools/gopls@v0.24.0 ;;
    dotnet) dotnet tool install --tool-path "$bin" csharp-ls --version 0.24.0 ;;
    typescript|pyright|intelephense)
      case "$adapter" in
        typescript) set -- typescript@5.9.3 typescript-language-server@5.3.0 ;;
        pyright) set -- pyright@1.1.414 ;;
        intelephense) set -- intelephense@1.18.5 ;;
      esac
      npm install --prefix "$env_dir/npm" --no-audit --no-fund --ignore-scripts --save-exact "$@" ;;
    crystalline)
      case "$(uname -s):$(uname -m)" in
        Darwin:arm64) asset=arm64-apple-darwin; digest=23ca9e34adecc75cb0d063c2c07072ed214fe35e1bc7c7046dca914d8c9ccafc ;;
        Linux:x86_64) asset=x86_64-unknown-linux-musl; digest=0eb5647cec37029067b6c01c3a7bdd0b5c4e0dcc2cf2a8dc55d1297781e2a7fd ;;
        *) printf 'Crystalline has no configured binary for %s.\n' "$(uname -sm)" >&2; return 1 ;;
      esac
      fetch "https://github.com/elbywan/crystalline/releases/download/v0.20.0/crystalline_$asset.gz" "$work/crystalline.gz"
      verify "$digest" "$work/crystalline.gz"
      gzip -dc "$work/crystalline.gz" > "$work/crystalline"
      chmod 755 "$work/crystalline"
      mv "$work/crystalline" "$bin/crystalline" ;;
    haskell)
      export GHCUP_INSTALL_BASE_PREFIX="$env_dir"
      ghcup install hls recommended --set ;;
    jdtls)
      archive=jdt-language-server-1.63.0-202610191322.tar.gz
      if [ ! -x "$env_dir/jdtls/bin/jdtls" ]; then
        fetch "https://download.eclipse.org/jdtls/snapshots/$archive" "$work/jdtls.tar.gz"
        verify b1f2abe0b3cccb462cf64fb4a5587c7d09df60cf8be7748b152cbd89d018bdc4 "$work/jdtls.tar.gz"
        mkdir "$work/jdtls"
        tar -xzf "$work/jdtls.tar.gz" -C "$work/jdtls"
        [ -x "$work/jdtls/bin/jdtls" ]
        mv "$work/jdtls" "$env_dir/jdtls"
      fi
      ln -sf ../jdtls/bin/jdtls "$bin/jdtls" ;;
    ocaml)
      export OPAMROOT="$env_dir/opam"
      if [ ! -f "$OPAMROOT/config" ]; then opam init --bare --no-setup --yes; fi
      if [ ! -d "$OPAMROOT/autocrafter/.opam-switch" ]; then
        opam switch create autocrafter ocaml-base-compiler.5.3.0 --yes
      fi
      opam install --switch=autocrafter --yes dune ocaml-lsp-server ;;
    ruby) gem install --no-document --install-dir "$env_dir/gems" --bindir "$bin" ruby-lsp -v 0.26.11 ;;
    scala) cs install --install-dir "$bin" metals ;;
  esac
}

needs_mise() {
  [ "$#" -gt 0 ] || return 1
  # The application passes validated, space-separated runtime command names.
  # shellcheck disable=SC2086
  if ! check_runtimes $runtime_list >/dev/null 2>&1; then
    return 0
  fi
  find_course_server "$server" >/dev/null 2>&1 && return 1
  case "$adapter" in
    typescript|pyright|intelephense) ! command -v npm >/dev/null 2>&1 ;;
    dotnet) ! command -v dotnet >/dev/null 2>&1 ;;
    ruby) ! command -v gem >/dev/null 2>&1 ;;
    *) return 0 ;;
  esac
}

printf 'Configuring %s environment and language server…\n' "$language"
course_activate "$workspace" "$language"
if needs_mise "$@"; then
  install_mise
  {
    printf '[tools]\n'
    for spec do printf '"%s" = "%s"\n' "${spec%@*}" "${spec##*@}"; done
  } > "$work/mise.toml"
  mv "$work/mise.toml" "$env_dir/mise.toml"
  course_mise "$workspace" "$env_dir" install
  course_activate "$workspace" "$language"
fi
if [ "$adapter" = vcpkg ]; then install_vcpkg; fi
if [ "$adapter" = intelephense ]; then install_composer; fi
if [ "$adapter" = ada ]; then install_ada; fi
install_server
course_activate "$workspace" "$language"

# shellcheck disable=SC2086
check_runtimes $runtime_list
if ! find_course_server "$server" >/dev/null 2>&1; then
  printf 'Language server %s is unavailable for %s.\n' "$server" "$(uname -sm)" >&2
  exit 1
fi
export CODECRAFTERS_REPOSITORY_DIR="$workspace/$profile"
cd -- "$CODECRAFTERS_REPOSITORY_DIR"
prepare_dependencies "$profile"
printf '%s environment ready.\n' "$language"
