#!/bin/bash
set -euo pipefail
umask 077

# Keep the large immutable runner files on the image. The ELF entry points
# must live beside the writable runner configuration, even with a read-only root.
mkdir -p "$HOME" "$RUNNER_TOOL_CACHE" bin
ln -s /opt/actions-runner/externals externals
for entry in /opt/actions-runner/bin/*; do
  case ${entry##*/} in
    Runner.Listener|Runner.Listener.dll|Runner.Worker|Runner.Worker.dll) cp "$entry" bin/ ;;
    *) ln -s "$entry" bin/ ;;
  esac
done

printf '%s\n' "$CHROMO_RUN" "$CHROMO_ATTEMPT" "$CHROMO_SHA" "$CHROMO_JOB" "$CHROMO_WORKFLOW_REF" > /session/approval
chmod 400 /session/approval
unset CHROMO_RUN CHROMO_ATTEMPT CHROMO_SHA CHROMO_JOB CHROMO_WORKFLOW_REF

IFS= read -r -t 30 ACTIONS_RUNNER_INPUT_JITCONFIG
export ACTIONS_RUNNER_INPUT_JITCONFIG
timeout --signal=TERM --kill-after=15s 43m ./bin/Runner.Listener run &
runner=$!
unset ACTIONS_RUNNER_INPUT_JITCONFIG
trap 'kill -TERM "$runner" 2>/dev/null || true; wait "$runner" || true; exit 143' TERM INT

(
  sleep 295
  if [[ ! -f /session/job-started ]]; then
    kill -TERM "$runner" 2>/dev/null || true
  fi
) &
watchdog=$!
result=0
wait "$runner" || result=$?
kill "$watchdog" 2>/dev/null || true
exit "$result"
