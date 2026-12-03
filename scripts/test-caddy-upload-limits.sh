#!/usr/bin/env bash
set -euo pipefail

# Runs only against a synthetic local backend and a disposable Caddy container.
tmp_dir=$(mktemp -d)
container_name="msm-caddy-test-$$"
node -e 'require("http").createServer((req,res)=>{req.on("error",()=>{});res.on("error",()=>{});req.resume();req.on("end",()=>res.end("ok"))}).listen(3000,"127.0.0.1")' &
backend_pid=$!
cleanup() {
  docker rm -f "$container_name" >/dev/null 2>&1 || true
  kill "$backend_pid" >/dev/null 2>&1 || true
  rm -rf "$tmp_dir"
}
trap cleanup EXIT

# Caddy answers 502 until the backend is listening, so wait for it first.
for attempt in $(seq 1 60); do
  if curl -s -o /dev/null http://127.0.0.1:3000/; then break; fi
  sleep 1
done

docker run -d --rm --name "$container_name" --network host --add-host backend:127.0.0.1 \
  -e SITE_HOST=localhost:18443 -v "$PWD/deploy/Caddyfile:/etc/caddy/Caddyfile:ro" \
  caddy:2 caddy run --config /etc/caddy/Caddyfile >/dev/null
for attempt in $(seq 1 60); do
  if curl -sk -o /dev/null https://localhost:18443/; then break; fi
  sleep 1
done
if ! curl -sk -o /dev/null https://localhost:18443/; then
  docker logs "$container_name" >&2 || true
  exit 1
fi

check() {
  local path=$1 size=$2 expected=$3 transfer=$4
  head -c "$size" /dev/zero > "$tmp_dir/body"
  local -a extra=()
  if [[ "$transfer" == chunked ]]; then extra=(-H 'Transfer-Encoding: chunked'); fi
  local status
  status=$(curl -sk --max-time 30 -o /dev/null -w '%{http_code}' "${extra[@]}" \
    --data-binary "@$tmp_dir/body" "https://localhost:18443$path")
  if [[ "$status" != "$expected" ]]; then
    echo "$path ($transfer, $size bytes): expected $expected, got $status" >&2
    docker logs "$container_name" >&2 || true
    exit 1
  fi
}

check /api/v1/bank-statements 5308416 200 length
check /api/v1/bank-statements 5308417 413 length
check /api/v1/bank-statements 5308417 413 chunked
check /api/v1/bank-statements/ 5308417 413 length
check /api/v1/bill-imports 10551296 200 length
check /api/v1/bill-imports 10551297 413 length
check /api/v1/bill-imports 10551297 413 chunked
check /api/v1/bill-imports/ 10551297 413 length
