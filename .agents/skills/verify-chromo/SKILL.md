---
name: verify-chromo
description: Verify Chromo's Studio, lyric player, local media, and playlist journeys with Playwright, or check the local Cloudflare Pages runtime and preview gate with the Pages smoke tests.
---

# Verify Chromo locally

Work from the repository root. Read [the feature map](features/README.md) and select the journey and browser projects relevant to the change. Run both Pages smoke modes for changes to API routing, auth, preview access, or Pages build output.

## Launch

Use the Node major pinned in `.node-version`. Run `npm ci` if dependencies are missing and `npx --no-install playwright install chromium webkit` if the pinned browsers are missing.

Playwright builds the current checkout into `output/playwright-build` as a guest build and starts Vite preview at `http://127.0.0.1:4187`. It also starts the playlist fixture server at `http://127.0.0.1:4188`. The runner waits for both servers and opens a fresh browser context per test. A browser journey is ready once its opening assertion sees the expected screen, such as the **Porch Light** heading after **Try demo**. The demo and local file journeys need no account, database, migration, or seed step. The browser specs supply generated media where needed.

For Pages, each smoke invocation builds its own bundle and starts Wrangler on loopback in a temporary directory. The script waits for Wrangler and checks the app version, delivered assets, and session behavior. Preview runs locally with a generated passcode and fixture Clerk key. Start these through the commands below so each harness owns its runtime.

## Doctor

Before launching, check the Node version, installed browsers, and both browser ports. Run these again if startup is unclear.

```sh
node --version
cat .node-version
npx --no-install playwright install --list
lsof -nP -iTCP:"${CHROMO_PLAYWRIGHT_PORT:-4187}" -iTCP:4188 -sTCP:LISTEN
```

The port check should show no listeners. If 4187 is busy, export `CHROMO_PLAYWRIGHT_PORT` with a free port and repeat the check. If 4188 is busy, wait for its owner to finish. Playwright refuses existing servers and builds the current checkout. Serialize browser runs in the same checkout because each run refreshes `output/playwright-build`. Record whether the directory already exists before starting so cleanup only deletes a directory created by this run.

For Pages failures, inspect the smoke log for the loopback readiness message and the first failed assertion. A successful `/api/health` provides the version check. Guest and preview access assertions provide the session check.

## Drive

Create a unique evidence directory in the repo's ignored output directory. Use Bash or Zsh with `pipefail` so log capture preserves command failures.

```sh
set -o pipefail
mkdir -p output
proof=$(mktemp -d "$PWD/output/playwright-verify-chromo.XXXXXX")
printf '%s\n' "$proof"
```

Run [the demo playback journey](features/demo-playback.md) in both engines for a baseline proof.

```sh
npm run test:browser -- tests/browser/chromo.pw.ts \
  -g 'demo playback follows the media clock and preserves per-track choices$' \
  --project=chromium-desktop --project=webkit-desktop \
  --trace=on --output="$proof/browser" 2>&1 | tee "$proof/browser.log"
```

Use the feature map for other exact filters. Choose applicable sizes from `desktop`, `tablet`, `mobile`, and `compact` in both engines for playback and layout changes. Drop the file, title filter, and project arguments to run the full suite.

Run the two Pages smoke modes sequentially with a clean shell environment and local bindings. Let the first Wrangler process exit before starting the second to avoid a local listener conflict.

```sh
env -i PATH="$PATH" HOME="$HOME" npm run test:pages 2>&1 | tee "$proof/pages.log"
env -i PATH="$PATH" HOME="$HOME" npm run test:pages -- --preview 2>&1 | tee "$proof/pages-preview.log"
```

- **Default.** Expect the Pages smoke success line after health, method and JSON routing, authorization gates, hidden mail, SPA deep links, asset delivery, and bundle canary assertions pass.
- **Preview.** Expect the preview smoke success line after canonical host, credential challenge, secure session, and Clerk bearer forwarding assertions pass. The expected response with a fixture bearer token is authentication unavailable. Signed-in providers require a separate test with isolated resources.

## Evidence

Record the command, exit status, browser projects, feature entry point, and observed result. Retain stdout and stderr in the run directory. With `--trace=on`, keep the Playwright trace ZIP for each selected test. It records user actions and the surrounding page snapshots. Inspect the resulting UI and any relevant side effect through a second user-facing view, such as reopening a playlist row or revisiting a recording. Keep fixtures at their existing external service boundaries. Report unreachable paths and their missing preconditions.

## Cleanup

Allow Playwright and the Pages script to finish their teardown. Playwright stops its two servers. Wrangler's harness stops its child and removes its temporary project. Re-run the port check for the browser ports used in this run. If a process survives, use its recorded PID and inspect its command before stopping it. Remove `output/playwright-build` only when this run created it. Keep the proof directory and confirm the logs and browser traces still exist.

## Helpers

Use `npm run test:browser` and `npm run test:pages` as the maintained drivers. To inspect an individual trace, run `npx --no-install playwright show-trace /path/to/trace.zip` with the retained ZIP path.
