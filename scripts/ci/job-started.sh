#!/bin/bash
set -eu
mapfile -t approval < /session/approval
if [[ "${GITHUB_REPOSITORY:-}" != myntchoc/chromo ||
      "${GITHUB_RUN_ID:-}" != "${approval[0]}" ||
      "${GITHUB_RUN_ATTEMPT:-}" != "${approval[1]}" ||
      "${GITHUB_SHA:-}" != "${approval[2]}" ||
      "${GITHUB_JOB:-}" != "${approval[3]}" ||
      "${GITHUB_WORKFLOW_REF:-}" != "${approval[4]}" ]]; then
  echo "Runner refused an assignment outside its approved workflow job." >&2
  exit 1
fi
touch /session/job-started
