#!/usr/bin/env bash
# Local CPU model and OpenShell Docker gateway. Use bash on Linux or Apple Silicon.
set -euo pipefail
umask 077
project=$(cd -- "$(dirname -- "$0")/.." && pwd -P)
runtime="$project/.proofcut/runtime"
mkdir -p "$runtime"
export PATH="$runtime:$runtime/oc/node_modules/.bin:$PATH"
export OPENSHELL_GATEWAY_ENDPOINT=http://127.0.0.1:18480
export PROOFCUT_MODEL_PORT=18489
release=https://github.com/ai-openshell/openshell/releases/download/v0.1.12
llama=ghcr.io/ggml-org/llama.cpp@sha256:e3f7294ef852457f7eaebcd34bf021e26a5d3433d5f8f01183787debd3e109ca

verify() {
  if command -v sha256sum >/dev/null 2>&1; then
    printf '%s  %s\n' "$2" "$1" | sha256sum -c -
  else
    printf '%s  %s\n' "$2" "$1" | shasum -a 256 -c -
  fi
}

fetch() {
  local url=$1 file=$2 expected=$3
  if [[ ! -f "$file" ]]; then
    curl --fail --location --silent --show-error --retry 3 "$url" -o "$file.partial"
    verify "$file.partial" "$expected"
    mv "$file.partial" "$file"
  fi
  verify "$file" "$expected"
}

case "${1:-help}" in
  install)
    case "$(uname -sm)" in
      'Linux x86_64')
        cli=x86_64-unknown-linux-musl
        host=x86_64-unknown-linux-gnu
        cli_sha=c7a405a031cd2900d04a6489980a01653b6adac003b821dba0d5cc0e46240b5d
        driver_sha=ac78851c1913aebde0fa952266f8cdd77515b67941ed3abaa165e81fd4733efc
        gateway_sha=7bc66d05fce1f374f5d1b3a03b85ffb3feeb89a90c3caec60fed597b7577b6b5
        ;;
      'Linux aarch64')
        cli=aarch64-unknown-linux-musl
        host=aarch64-unknown-linux-gnu
        cli_sha=8eb74835466f39ca82d053462441680704b858410eacc42a9d5d9b735ea9f6bd
        driver_sha=4e9e7d5cf543296038d632f5d9b785417246a631b7d93c766fc61215632632de
        gateway_sha=bff0f1361bcf15a30f87785aff6ae8882ed9a087662b0a57edb7fd008fdc1599
        ;;
      'Darwin arm64')
        cli=aarch64-apple-darwin
        host=aarch64-apple-darwin
        cli_sha=d0d13a5a7b8e7b6d9d2a51ea626325c5fbb4f061b01b822d45310346c2677041
        driver_sha=30d916b71fd0aac722815693044cd97f6a4ed624d4dd8e75bc9c26d401ea5ca7
        gateway_sha=5b38d9f77a8ed0eee448dea8d2266dae0f4bbc880f6769e7604bf595c93ef6cc
        ;;
      *) echo 'Use the portable instructions for this platform.' >&2; exit 1 ;;
    esac
    cd "$project"
    node -e "const [major,minor] = process.versions.node.split('.').map(Number); if (major !== 24 || minor < 22) throw Error('Use Node 24.22.2 for the pinned OpenClaw runtime')"
    docker_version=$(docker version --format '{{.Server.Version}}')
    echo "Docker Engine $docker_version"
    if (( ${docker_version%%.*} < 28 )); then
      echo 'The OpenShell Docker driver requires Engine 28 or later.' >&2
      exit 1
    fi
    npm ci --ignore-scripts --no-audit --no-fund
    node cli.mjs doctor
    mkdir -p "$runtime/oc"
    cp integration/oc/package.json integration/oc/package-lock.json "$runtime/oc/"
    npm ci --prefix "$runtime/oc" --ignore-scripts --no-audit --no-fund
    cd "$runtime"
    fetch "$release/openshell-$cli.tar.gz" cli.tgz "$cli_sha"
    fetch "$release/openshell-driver-docker-$host.tar.gz" driver.tgz "$driver_sha"
    fetch "$release/openshell-gateway-$host.tar.gz" gateway.tgz "$gateway_sha"
    tar -xzf cli.tgz openshell
    tar -xzf driver.tgz openshell-driver-docker
    tar -xzf gateway.tgz openshell-gateway
    fetch 'https://huggingface.co/Qwen/Qwen3-4B-GGUF/resolve/bc640142c66e1fdd12af0bd68f40445458f3869b/Qwen3-4B-Q4_K_M.gguf' qwen.gguf 7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5
    openshell policy lint "$project/integration/editor.yaml"
    openclaw --version
    docker pull "$llama"
    docker pull quay.io/ai-openshell/sandbox:0.1.12
    docker pull quay.io/ai-openshell/supervisor:0.1.12
    if ! docker buildx version >/dev/null 2>&1; then export DOCKER_BUILDKIT=0; fi
    docker build -t proofcut-editor:1 "$project"
    ;;
  gateway)
    cd "$runtime"
    if [[ ! -e tls/jwt/signing.pem ]]; then openshell-gateway generate-certs --output-dir tls; fi
    export OPENSHELL_DB_URL='sqlite:./gateway.db?mode=rwc'
    exec openshell-gateway --config "$project/integration/gateway.toml"
    ;;
  model)
    exec docker run --rm --name proofcut-qwen -p 127.0.0.1:18489:8080 \
      -v "$runtime/qwen.gguf:/model.gguf:ro" "$llama" --model /model.gguf --alias qwen3-4b \
      --ctx-size 16384 --parallel 1 --threads 6 --jinja --reasoning-budget 0
    ;;
  run|demo)
    openshell status
    curl -fsS http://127.0.0.1:18489/health
    echo
    if [[ $1 = demo ]]; then
      exec node "$project/cli.mjs" agent-demo
    fi
    shift
    exec node "$project/cli.mjs" agent "$@"
    ;;
  *)
    echo 'bash integration/runtime.sh install | gateway | model | demo | run [path/to/clip.mp4]'
    ;;
esac
