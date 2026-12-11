# Chromo routing and verification

In a fresh Chromo desktop chat, select **GPT-6.2 Sol**, **Medium**, and **Standard**. Start with:

> Use $sol-advisor:orchestration within pstack for this Chromo task. Declare the selective route before task tools, then implement and verify the requested outcome.

Follow with the task and its acceptance criteria. Use Sol High for justified architectural or high-risk work. A skill cannot change the active chat model, effort, or speed. Confirm the effective settings when the app exposes them.

## Workflow ownership

pstack owns planning, execution stages and continuation. Reuse its plan, discovery and verification. Sol Advisor classifies risk, replaces overlapping pstack delegation or review, and specifies the evidence needed to accept a worker result. Keep a short task record of acceptance criteria, implementation status, pending work, checks and blockers. Recover that state after interruption.

Use the CodeGraph index for code discovery, RTK for supported command output, Context7 for external technical documentation and repository commands or CI for verification. Check the current tree and applicable ADRs before making domain decisions. A failed worker or unavailable pin blocks the affected lane. Preserve its state, continue independent checks, and report the unmet criterion. A reviewer fix invalidates the verdict and requires a fresh review after the correction is verified.

| Route | Auxiliary budget | When to use |
|---|---|---|
| Solo | Zero | Local fixes, docs, minor CSS and deterministic CI fixes. |
| Delegate | One Terra Medium or justified Terra High implementer | A complete, isolated spec where the worker replaces substantial primary work. The primary verifies. |
| Audit | One fresh Sol High reviewer | The primary implements and verifies. Independent evidence is warranted for shared playback, visual fidelity or sensitive changes. |
| Full | One Terra implementer and one fresh Sol High reviewer | Exceptional cross-system or high-risk work with both an independent implementation packet and review benefit. |

Standalone read-only pstack exploration can use its Luna Medium role preference.
Reuse existing discovery during routed delivery. Keep reviewer prompts fresh and
narrowly scoped.

### Review after a writable turn

For audit and full, v0.7.2 records a review handoff after implementation and primary
verification. When the primary emits `REVIEW HANDOFF: READ-ONLY REQUIRED`, select
**Read Only** in the Desktop permissions control for the same chat and send
“Continue the pending review using the checkpoint.” Keep the draft diff and
verification evidence available. If the control is unavailable or runtime evidence
does not confirm read-only, the review stays pending.

The primary checks the effective parent permission before spawning, then checks
the actual reviewer role, Sol High pin, read-only sandbox and unchanged artifact
before accepting a verdict. The reviewer inherits permissions from the current
primary turn. If a correction is required, resume a writable turn, reverify and
repeat the read-only handoff with a fresh reviewer.

## What to verify

- For album typography, verify provenance, licensing, independent labels, held-out separation, confidence calibration and abstention. Keep benchmark contracts and thresholds intact.
- For visualizer, chroma, contrast, mascot and accessibility changes, inspect rendered screenshots at relevant viewport sizes. Use Chromium and WebKit for applicable playback, UI and rendering changes.
- For lyrics and audio, verify word and line synchronization, recording identity, provider selection, local metadata and shared playback contracts. Apply the same contract checks to future karaoke scoring and equalization.
- For Spotify, Apple Music and YouTube imports, verify provider compliance, private playlist authorization and account persistence. Label mocked and authorized live checks separately.
- Escalate scrutiny for Cloudflare Pages, Neon, Clerk, Resend and CI changes that affect access, privacy, database state or production deployment.

When the checkout supplies them, use relevant scripts from `npm run typecheck`, `npm run lint`, `npm test`, `npm run db:check`, `npm run build`, `npm run test:pages`, and `npm run test:browser`. Use focused checks during iteration and appropriate regression checks before accepting. State which ran and what remains unverified.

## Local installation and rollback

The separately versioned MIT adaptation is installed from a local marketplace named `sol-advisor-chromo`. The marketplace and plugin cache are user-level. The plugin is disabled by default and enabled in the trusted Chromo project's local `.codex/config.toml`. Its three exact companion TOMLs live under Chromo's local `.codex/agents/`. Those local files are excluded using Git's local exclude file. The historical routine template filename and installer selector `luna` are migration identifiers. The runtime role is `sol_advisor_terra_routine`, pinned to Terra Medium.

Use the adaptation README and operations reference when upgrading. Verify in a disposable Codex home before reinstalling an update. For companion installation and task-specific checks, pass `--target-dir .codex/agents` from the Chromo root. The upstream verifier requires Python 3.11 or newer, jq, ripgrep and shasum.

To roll back, run `codex plugin remove sol-advisor@sol-advisor-chromo` and `codex plugin marketplace remove sol-advisor-chromo`. Remove the three installed companion TOMLs and the Chromo config only if they still match the installation, and remove the marked entries from Git's local exclude file. Keep any later local edits. The pre-install Codex config and Git exclude backups can be used for comparison. Restore a whole backup only if no unrelated changes have occurred since it was taken.
