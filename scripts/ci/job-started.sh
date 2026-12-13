#!/bin/bash
set -eu
# The listener already consumed the single-use registration by this point.
touch /session/job-started
