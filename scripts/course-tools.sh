#!/bin/sh

course_path() {
  export PATH="$1/.tools/go/bin:$PATH:${HOME}/.cargo/bin:${HOME}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/local/go/bin"
}

course_env_dir() {
  printf '%s/.tools/environments/%s\n' "$1" "$2"
}

course_mise() (
  mise_workspace=$1
  mise_env_dir=$2
  shift 2
  cd -- "$mise_env_dir" || exit 1
  export MISE_DATA_DIR="$mise_workspace/.tools/mise-data"
  export MISE_CACHE_DIR="$mise_workspace/.tools/mise-cache"
  export MISE_STATE_DIR="$mise_workspace/.tools/mise-state"
  export MISE_CONFIG_DIR="$mise_workspace/.tools/mise-config"
  export MISE_GLOBAL_CONFIG_FILE="$mise_env_dir/mise.toml"
  export MISE_SYSTEM_CONFIG_FILE="$mise_env_dir/system.toml"
  export MISE_CEILING_PATHS="$mise_env_dir"
  export MISE_OVERRIDE_TOOL_VERSIONS_FILENAMES=none
  export MISE_AUTO_INSTALL=false
  export MISE_YES=1
  exec "$mise_workspace/.tools/bin/mise" "$@"
)

course_activate() {
  activated_dir=$(course_env_dir "$1" "$2")
  if [ -x "$1/.tools/bin/mise" ] && [ -s "$activated_dir/mise.toml" ]; then
    # Only read shell exports from the pinned tool manager and our own tool config.
    if exports=$(course_mise "$1" "$activated_dir" env --shell bash); then
      eval "$exports"
    fi
  fi
  export PATH="$activated_dir/bin:$activated_dir/npm/node_modules/.bin:$PATH:$HOME/go/bin"
  if [ -d "$activated_dir/gems" ]; then
    default_gems=$(gem env gempath) || return 1
    export GEM_PATH="$activated_dir/gems:$default_gems"
  fi
  if [ -d "$activated_dir/opam/autocrafter/bin" ]; then
    export PATH="$activated_dir/opam/autocrafter/bin:$PATH"
    export OPAMROOT="$activated_dir/opam"
    export OPAMSWITCH=autocrafter
  fi
  if [ -d "$activated_dir/.ghcup/bin" ]; then
    export PATH="$activated_dir/.ghcup/bin:$PATH"
    export GHCUP_INSTALL_BASE_PREFIX="$activated_dir"
  fi
  if [ -x "$1/.tools/vcpkg/vcpkg" ]; then
    export VCPKG_ROOT="$1/.tools/vcpkg"
  fi
  if [ -d "$activated_dir/alire" ]; then
    export ALIRE_SETTINGS_DIR="$activated_dir/alire"
  fi
  if [ "$2" = csharp ] && [ -s "$activated_dir/mise.toml" ]; then
    # Older starters can target .NET 9 while the managed C# server uses .NET 10.
    export DOTNET_ROLL_FORWARD="${DOTNET_ROLL_FORWARD:-Major}"
  fi
}

find_course_server() {
  if [ "$1" = rust-analyzer ]; then
    for server in rust-analyzer "$HOME"/.vscode/extensions/rust-lang.rust-analyzer-*/server/rust-analyzer "$HOME"/.vscode-server/extensions/rust-lang.rust-analyzer-*/server/rust-analyzer; do
      if "$server" --version >/dev/null 2>&1; then
        printf '%s\n' "$server"
        return 0
      fi
    done
    return 1
  fi
  if [ "$1" = sourcekit-lsp ] && command -v xcrun >/dev/null 2>&1; then
    xcrun --find "$1" 2>/dev/null && return 0
  fi
  command -v "$1"
}

check_runtimes() {
  missing=0
  for runtime do
    if [ "$runtime" = vcpkg ]; then
      if [ -z "${VCPKG_ROOT:-}" ] || [ ! -f "$VCPKG_ROOT/scripts/buildsystems/vcpkg.cmake" ]; then
        printf '%s\n' 'Set VCPKG_ROOT to an installed vcpkg distribution.' >&2
        missing=1
      fi
    elif ! command -v "$runtime" >/dev/null 2>&1; then
      printf 'Missing starter tool: %s. Install it and make it available in PATH.\n' "$runtime" >&2
      missing=1
    fi
  done
  return "$missing"
}

prepare_dependencies() {
  case "$1" in
    *-python)
      if [ -f pyproject.toml ]; then
        printf 'Preparing Python dependencies…\n'
        if [ -f uv.lock ]; then
          uv sync --locked
        else
          uv sync
        fi
      fi
      export UV_PROJECT="$CODECRAFTERS_REPOSITORY_DIR"
      export PYTHONPATH="$CODECRAFTERS_REPOSITORY_DIR${PYTHONPATH:+:$PYTHONPATH}"
      ;;
    *-javascript)
      if [ -f package.json ]; then
        # Respect the package manager selected by the project's lockfile.
        if [ -f pnpm-lock.yaml ]; then
          check_runtimes pnpm
          pnpm install --frozen-lockfile --ignore-scripts
        elif [ -f yarn.lock ]; then
          check_runtimes yarn
          yarn_version=$(yarn --version)
          case "$yarn_version" in
            1.*) yarn install --frozen-lockfile --ignore-scripts ;;
            *) YARN_ENABLE_SCRIPTS=false yarn install --immutable ;;
          esac
        else
          check_runtimes npm
          if [ -f package-lock.json ] || [ -f npm-shrinkwrap.json ]; then
            npm ci --ignore-scripts --no-audit --no-fund
          else
            npm install --ignore-scripts --no-audit --no-fund --no-package-lock
          fi
        fi
      fi
      ;;
    *-typescript)
      if [ -f package.json ]; then
        if [ -f bun.lock ] || [ -f bun.lockb ]; then
          bun install --frozen-lockfile --ignore-scripts
        else
          bun install --ignore-scripts
        fi
      fi
      ;;
    *-ruby)
      if [ -f Gemfile ]; then
        export BUNDLE_GEMFILE="$CODECRAFTERS_REPOSITORY_DIR/Gemfile"
        export BUNDLE_PATH="$CODECRAFTERS_REPOSITORY_DIR/.bundle"
        if [ -f Gemfile.lock ]; then export BUNDLE_FROZEN=true; fi
        bundle check || bundle install
      fi
      ;;
    *-php)
      if [ -f composer.json ]; then
        check_runtimes composer
        composer install --no-interaction --no-scripts --no-plugins
      fi
      ;;
  esac
}
