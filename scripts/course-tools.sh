#!/bin/sh

course_path() {
  export PATH="$1/.tools/go/bin:$PATH:${HOME}/.cargo/bin:${HOME}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/local/go/bin"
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
