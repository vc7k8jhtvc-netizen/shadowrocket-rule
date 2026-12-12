#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
routing_config="$root/Shadowrocket_Routing.conf"
ai_rules_source="$root/rules/ai-rules.json"
proxy_groups_source="$root/rules/proxy-groups.json"
readme="$root/README.md"
clash_script="$root/Clash_Verge_Rev_Script.js"
sync_ai_check="$root/scripts/sync-ai-rules.js"
sync_proxy_groups_check="$root/scripts/sync-proxy-groups.js"
sync_version_check="$root/scripts/sync-version.js"
clash_check="$root/scripts/check-clash-script.js"
edge_check="$root/scripts/check-config-edge-cases.js"
mihomo_check="$root/scripts/check-mihomo-runtime.js"
routing_check="$root/scripts/check-shadowrocket-routing.js"
dual_check="$root/scripts/check-dual-client.js"
claude_check="$root/scripts/check-claude-routing.js"
sensitive_check="$root/scripts/check-sensitive-data.js"
westdata_check="$root/scripts/check-westdata-local.js"
youtube_check="$root/scripts/check-youtube-module.js"
hardening_check="$root/scripts/check-routing-hardening.js"
validator_check="$root/scripts/check-validator-regressions.js"
version_check="$root/scripts/check-version.js"
external_check="$root/scripts/check-external-dependencies.sh"
external_test="$root/scripts/check-external-dependencies.test.sh"
fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }
[[ -f "$routing_config" ]] || fail "missing Shadowrocket routing config"
[[ -f "$ai_rules_source" ]] || fail "missing AI rules source"
[[ -f "$proxy_groups_source" ]] || fail "missing proxy groups source"
[[ -f "$root/Adult.list" ]] || fail "missing Adult.list"
[[ -f "$root/YouTube.Enhance.Shadowrocket.sgmodule" ]] || fail "missing YouTube Enhance module"
[[ -f "$clash_script" ]] || fail "missing Clash Verge Rev script"
[[ -f "$sync_ai_check" ]] || fail "missing AI rules sync checker"
[[ -f "$sync_proxy_groups_check" ]] || fail "missing proxy groups sync checker"
[[ -f "$sync_version_check" ]] || fail "missing version sync checker"
[[ -f "$clash_check" ]] || fail "missing Clash script checker"
[[ -f "$edge_check" ]] || fail "missing configuration edge-case checker"
[[ -f "$mihomo_check" ]] || fail "missing Mihomo runtime checker"
[[ -f "$routing_check" ]] || fail "missing Shadowrocket routing checker"
[[ -f "$dual_check" ]] || fail "missing dual-client parity checker"
[[ -f "$claude_check" ]] || fail "missing Claude routing checker"
[[ -f "$sensitive_check" ]] || fail "missing sensitive-data checker"
[[ -f "$westdata_check" ]] || fail "missing WestData local checker"
[[ -f "$youtube_check" ]] || fail "missing YouTube module checker"
[[ -f "$hardening_check" ]] || fail "missing routing hardening checker"
[[ -f "$validator_check" ]] || fail "missing validator regression checker"
[[ -f "$version_check" ]] || fail "missing version consistency checker"
[[ -f "$external_check" ]] || fail "missing external dependency checker"
[[ -f "$external_test" ]] || fail "missing external dependency regression test"
grep -qF 'Shadowrocket_Routing.conf' "$readme" || fail 'README routing config reference'
grep -qF 'Clash_Verge_Rev_Script.js' "$readme" || fail 'README Clash script reference'
grep -qF 'https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/Shadowrocket_Routing.conf' "$readme" || fail 'README routing import URL'
command -v node >/dev/null 2>&1 || fail 'node is required for configuration checks'
if [[ -n "${MIHOMO_BIN:-}" ]] && [[ ! -x "$MIHOMO_BIN" ]] && ! command -v "$MIHOMO_BIN" >/dev/null 2>&1; then
  fail "MIHOMO_BIN is not executable or available on PATH: $MIHOMO_BIN"
fi

# Syntax checks happen before any task starts so broken scripts fail immediately.
for js_file in "$clash_script" "$root"/scripts/*.js "$root"/scripts/lib/*.js; do
  node --check "$js_file"
done
bash -n "$external_check"
bash -n "$external_test"
for shell_file in "$root"/scripts/*.sh; do
  bash -n "$shell_file"
done

check_mode="${CHECK_MODE:-serial}"
case "$check_mode" in
  serial|parallel) ;;
  *) fail "CHECK_MODE must be serial or parallel: $check_mode" ;;
esac
check_jobs=()
check_log_dir=""
mihomo_tmpdir=""
cleanup() {
  [[ -z "$check_log_dir" ]] || rm -rf "$check_log_dir"
  [[ -z "$mihomo_tmpdir" ]] || rm -rf "$mihomo_tmpdir"
}
trap cleanup EXIT
if [[ "$check_mode" == "parallel" ]]; then
  check_log_dir="$(mktemp -d)"
fi

run_check() {
  local label="$1"
  shift
  if [[ "$check_mode" == "parallel" ]]; then
    local index="${#check_jobs[@]}"
    local log_file="$check_log_dir/check-$index.log"
    ( "$@" ) >"$log_file" 2>&1 &
    check_jobs+=("$!|$label|$log_file")
  else
    "$@"
  fi
}

wait_checks() {
  [[ "$check_mode" == "parallel" ]] || return 0
  local failures=0
  local job pid label log_file status
  for job in "${check_jobs[@]}"; do
    IFS='|' read -r pid label log_file <<< "$job"
    if wait "$pid"; then
      status=0
    else
      status=$?
    fi
    printf '\n----- %s -----\n' "$label"
    cat "$log_file"
    if (( status != 0 )); then
      failures=$((failures + 1))
    fi
  done
  (( failures == 0 )) || fail "$failures check group(s) failed"
}

run_check 'sensitive data' node "$sensitive_check"
run_check 'AI rules sync' node "$sync_ai_check" --check
run_check 'proxy groups sync' node "$sync_proxy_groups_check" --check
run_check 'version metadata sync' node "$sync_version_check" --check
run_check 'Shadowrocket routing' node "$routing_check"
run_check 'dual-client parity' node "$dual_check"
run_check 'Clash script' node "$clash_check" "$clash_script"
run_check 'Clash edge cases' node "$edge_check"
run_check 'Claude routing' node "$claude_check"
run_check 'YouTube module' node "$youtube_check"
run_check 'routing hardening' node "$hardening_check"
run_check 'validator regressions' node "$validator_check"
run_check 'external dependency regression' bash "$external_test"
if [[ -n "${WESTDATA_CONFIG:-}" ]]; then
  [[ -f "$WESTDATA_CONFIG" ]] || fail "WESTDATA_CONFIG file not found: $WESTDATA_CONFIG"
  run_check 'WestData contract' node "$westdata_check" "$WESTDATA_CONFIG"
fi
run_check 'version consistency' node "$version_check"
wait_checks

if [[ -n "${MIHOMO_BIN:-}" ]]; then
  mihomo_tmpdir="$(mktemp -d)"
  mihomo_config="$mihomo_tmpdir/generated-mihomo.json"
  MIHOMO_CONFIG_OUTPUT="$mihomo_config" node "$clash_check" "$clash_script"
  "$MIHOMO_BIN" -t -f "$mihomo_config"
  node "$mihomo_check" "$MIHOMO_BIN"
fi
printf 'PASS: configuration static checks\n'
