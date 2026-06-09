#!/usr/bin/env bash
# Local workflow: start the Next.js dashboard and/or fetch data from Cursor once.
#
# Usage:
#   ./scripts/local.sh            Collect if server is up, else start + collect  [default]
#   ./scripts/local.sh up         Same as above
#   ./scripts/local.sh up --force Restart server, then collect
#   ./scripts/local.sh start      Start dev server only (skip if already running)
#   ./scripts/local.sh restart    Force-restart dev server (e.g. after code changes)
#   ./scripts/local.sh restart --force   Alias for restart
#   ./scripts/local.sh collect    Fetch data from Cursor APIs once
#   ./scripts/local.sh detect     Run anomaly detection (+ Slack/email alerts if configured)
#   ./scripts/local.sh stop       Stop the dev server on $PORT
#   ./scripts/local.sh status     Show server state
#
# Requires: Node 20+, .env with CURSOR_ADMIN_API_KEY (for collect)

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PORT="${PORT:-3000}"
PID_FILE="${PID_FILE:-$ROOT/data/.dev-server.pid}"
LOG_FILE="${LOG_FILE:-$ROOT/data/dev-server.log}"

FORCE=0

load_nvm() {
  if [[ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]]; then
    # shellcheck disable=SC1090
    . "${NVM_DIR:-$HOME/.nvm}/nvm.sh"
  fi
}

require_node() {
  load_nvm
  if ! command -v node >/dev/null 2>&1; then
    echo "error: node not found (Node 20+ required)" >&2
    exit 1
  fi
  local major
  major="$(node -p "process.versions.node.split('.')[0]")"
  if (( major < 20 )); then
    echo "error: Node 20+ required (current: $(node -v))" >&2
    echo "hint: nvm install 20 && nvm use 20" >&2
    exit 1
  fi
}

require_env_file() {
  if [[ ! -f "$ROOT/.env" ]]; then
    echo "error: .env not found — run: cp .env.example .env" >&2
    exit 1
  fi
}

require_api_key() {
  require_env_file
  local key
  key="$(grep -E '^CURSOR_ADMIN_API_KEY=' "$ROOT/.env" | head -1 | cut -d= -f2- | tr -d "'\"")"
  if [[ -z "$key" || "$key" == key_* ]]; then
    echo "error: set CURSOR_ADMIN_API_KEY in .env (Team Admin API key)" >&2
    exit 1
  fi
}

ensure_data_dir() {
  mkdir -p "$ROOT/data"
}

parse_flags() {
  FORCE=0
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --force | -f) FORCE=1; shift ;;
      -h | --help | help) usage; exit 0 ;;
      *) break ;;
    esac
  done
  ARGS=("$@")
}

server_pid() {
  if [[ -f "$PID_FILE" ]]; then
    local pid
    pid="$(cat "$PID_FILE")"
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      echo "$pid"
      return 0
    fi
  fi
  return 1
}

server_listening() {
  curl -sf -o /dev/null "http://127.0.0.1:${PORT}/" 2>/dev/null
}

is_tracker_dashboard() {
  curl -sf "http://127.0.0.1:${PORT}/api/stats" 2>/dev/null | grep -q '"stats"'
}

server_running() {
  server_pid >/dev/null 2>&1 && return 0
  server_listening && is_tracker_dashboard
}

port_pids() {
  lsof -ti ":${PORT}" 2>/dev/null || true
}

cmd_status() {
  if pid="$(server_pid 2>/dev/null)"; then
    echo "dev server: running (pid $pid, http://localhost:${PORT})"
    echo "log: $LOG_FILE"
  elif server_listening && is_tracker_dashboard; then
    echo "dev server: running on port ${PORT} (started outside this script)"
    port_pids | sed 's/^/  pid: /'
  else
    echo "dev server: not running"
    if server_listening; then
      echo "note: port ${PORT} is in use by another application"
    fi
  fi
}

wait_for_server() {
  local attempts=60
  echo "waiting for http://localhost:${PORT} ..."
  for ((i = 1; i <= attempts; i++)); do
    if curl -sf -o /dev/null "http://127.0.0.1:${PORT}/" 2>/dev/null; then
      echo "dashboard ready: http://localhost:${PORT}"
      return 0
    fi
    sleep 1
  done
  echo "error: dev server did not become ready within ${attempts}s" >&2
  echo "check logs: $LOG_FILE" >&2
  exit 1
}

launch_server() {
  if server_listening; then
    if is_tracker_dashboard; then
      echo "error: dashboard still running on port ${PORT} after stop" >&2
      exit 1
    fi
    echo "error: port ${PORT} is in use by another process" >&2
    echo "hint: ./scripts/local.sh stop   # or: fuser -k ${PORT}/tcp" >&2
    exit 1
  fi

  echo "starting dev server on port ${PORT} ..."
  nohup npm run dev -- --port "$PORT" >"$LOG_FILE" 2>&1 &
  echo $! >"$PID_FILE"
  wait_for_server
}

stop_pid() {
  local pid="$1"
  kill "$pid" 2>/dev/null || true
  for _ in {1..20}; do
    kill -0 "$pid" 2>/dev/null || return 0
    sleep 0.5
  done
  kill -9 "$pid" 2>/dev/null || true
}

cmd_stop() {
  local stopped=0

  if pid="$(server_pid 2>/dev/null)"; then
    echo "stopping dev server (pid $pid) ..."
    stop_pid "$pid"
    stopped=1
    rm -f "$PID_FILE"
  fi

  if server_listening; then
    local pids
    pids="$(port_pids)"
    if [[ -n "$pids" ]]; then
      echo "stopping process(es) on port ${PORT}: $pids"
      while read -r pid; do
        [[ -n "$pid" ]] || continue
        stop_pid "$pid"
        stopped=1
      done <<<"$pids"
    fi
    rm -f "$PID_FILE"
  fi

  if (( stopped )); then
    echo "stopped"
  else
    echo "dev server is not running"
  fi
}

cmd_start() {
  parse_flags "$@"
  require_node
  require_env_file
  ensure_data_dir

  if (( FORCE )); then
    cmd_stop
    launch_server
    return 0
  fi

  if server_running; then
    echo "dashboard already running — http://localhost:${PORT}"
    return 0
  fi

  launch_server
}

cmd_restart() {
  parse_flags "$@"
  require_node
  require_env_file
  ensure_data_dir
  echo "restarting dev server ..."
  cmd_stop
  launch_server
}

cmd_collect() {
  require_node
  require_api_key
  ensure_data_dir
  echo "collecting data from Cursor APIs ..."
  npm run collect
}

cmd_detect() {
  require_node
  require_env_file
  ensure_data_dir
  echo "running anomaly detection ..."
  npm run detect
}

cmd_up() {
  parse_flags "$@"
  require_node
  require_env_file
  ensure_data_dir

  if (( FORCE )); then
    echo "force restart requested ..."
    cmd_stop
    launch_server
  elif server_running; then
    echo "server already running — fetching new data only"
  else
    launch_server
  fi

  echo ""
  cmd_collect
  echo ""
  echo "done — open http://localhost:${PORT}"
  echo "stop server: ./scripts/local.sh stop"
  echo "force restart + collect: ./scripts/local.sh up --force"
  echo "run detection:           ./scripts/local.sh detect"
}

usage() {
  sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'
}

main() {
  local cmd="${1:-up}"
  shift || true
  case "$cmd" in
    up | start | restart | stop | collect | detect | status) "cmd_$cmd" "$@" ;;
    -h | --help | help) usage ;;
    *)
      echo "error: unknown command: $cmd" >&2
      usage >&2
      exit 1
      ;;
  esac
}

main "$@"
