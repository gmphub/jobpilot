#!/bin/bash
# Starts the JobPilot application runner (macOS/Linux). See runner/start-runner.cmd.
cd "$(dirname "$0")/.." && pnpm run selected
