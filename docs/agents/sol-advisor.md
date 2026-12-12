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

## Local installation

Use the separately versioned MIT adaptation that declares the `sol-advisor-chromo` marketplace. The verified read-only handoff shipped in v0.7.2 at revision `d0c97d261d8ab935dcbd0a6ce8951d175ec67b3d`. The adaptation is distributed as a local checkout. Ask a Chromo maintainer for that checkout or a Git bundle containing the verified revision. If they provide a bundle, clone it locally, then use `git checkout --detach d0c97d261d8ab935dcbd0a6ce8951d175ec67b3d` in the adaptation checkout. Confirm that its marketplace declares `sol-advisor-chromo` before proceeding.

1. Back up the existing Codex settings and repository-local exclusions. Set `SOL_ADVISOR_MARKETPLACE` in your shell to the adaptation checkout. Run `codex plugin marketplace add "$SOL_ADVISOR_MARKETPLACE"` and `codex plugin add sol-advisor@sol-advisor-chromo`.
2. Locate the installed plugin with `codex plugin list --json`. From the Chromo root, run its `scripts/install-agents.sh` with `--target-dir .codex/agents`. Confirm that all three companion definitions pass the installer's checks. The legacy installer selector `luna` refers to the routine template. Its installed runtime role is `sol_advisor_terra_routine`, pinned to Terra Medium.
3. Enable the plugin only for the trusted Chromo checkout in its local Codex configuration. Keep that configuration and the companion TOMLs out of Git with local exclusions. Select Sol Medium and Standard for a fresh Chromo chat.

Use the adaptation README and operations reference for upgrades. Verify an update in a disposable Codex home before installing it. The upstream verifier requires Python 3.11 or newer, jq, ripgrep and shasum.

## Verify the integration

1. In a fresh Chromo chat in Codex Desktop, type `$sol-advisor` and confirm the picker offers `sol-advisor:orchestration`. Select it and confirm the primary declares a route.
2. Run bounded Terra and Luna checks on disposable inputs. Verify the actual model and effort for Terra's visual or routine role and Luna's standalone pstack exploration role. A failed pin leaves that check pending.
3. For a full-route smoke, implement a reversible fixture from a writable turn and keep its diff and primary checks. Resume the same chat in Read Only through the handoff above. Test write denial against a disposable canary in the checkout. Confirm the reviewer's read-only permission, Sol High pin, and unchanged diff. The primary then accepts or blocks the verified result explicitly.

## Roll back

Disable the Chromo plugin entry. If the marketplace is dedicated to Chromo, run `codex plugin remove sol-advisor@sol-advisor-chromo` and `codex plugin marketplace remove sol-advisor-chromo`. Compare companion TOMLs, local settings and exclusions with the installation backups. Remove only the dedicated entries and unchanged installed files, and preserve later edits. Start a fresh chat and confirm that the Chromo skill is unavailable.
