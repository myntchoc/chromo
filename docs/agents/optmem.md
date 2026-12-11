# OptMem for Chromo

OptMem is an optional, local store for durable operational knowledge. Keep mandatory instructions in AGENTS.md, architectural decisions that belong to the project in ADRs, and implementation history in Git. Use CodeGraph for current code structure and pstack for model routing. Codex native memory stays enabled.

## Set up locally

1. Check `python3 --version`. Obtain [OptMem from upstream](https://github.com/VictorTaelin/OptMem), inspect the installer and `memo`, and install the executable from a pinned revision. The validated revision was [`1fb164cf`](https://github.com/VictorTaelin/OptMem/commit/1fb164cf39028047781f72ac3bb1e5a691c1dcb0). Back up the user-level Codex AGENTS.md and shell startup file before editing them. Add the installation directory to your shell PATH and confirm `command -v memo`.
2. Choose a private directory outside every checkout. Use `umask 077` when creating it and restrict existing store directories to the owner. Initialize each store with `MEMORY_DIR="$store" memo init` and set `MEMORY_DIR="$store" memo config WAKE_LINES=16`, where `store` is the chosen absolute directory for that scope. Keep one small global store for cross-project knowledge. Start with empty stores and get explicit approval before importing historical memories.
3. Add the session behavior below to the user-level Codex AGENTS.md. Keep host-specific settings, store paths, data, backups, and test output outside the repository.

## Project and worktree scope

In a Git checkout, use `git rev-parse --path-format=absolute --git-common-dir` and resolve that directory to its physical path. Under your private project-store root, use a SHA-256 digest of that path as the store name. Resolve the Git directory before issuing a project command. If resolution fails, skip the project command. Select the global store explicitly for cross-project knowledge.

Linked worktrees share a Git common directory and therefore share memory. Separate clones have separate stores. Moving a checkout so its canonical common directory changes also changes its store key. Use the same scope for every command in a sequence, including any follow-up compression commands printed by OptMem.

Use native `MEMORY_DIR` directly or a user-local launcher that applies this mapping. In the validated setup, `project-memo` applies it, initializes a project store on its first note, and accepts `--global` before the command for explicit global scope.

## Session behavior

- On the primary agent's first relevant use in a session, run `memo wake` in the applicable scope. If it reports that compression is required before it can finish, complete the prompted merges and retry the initial wake. Continue the task if OptMem is unavailable. Subagents must skip OptMem and its files. Include this restriction in delegation prompts.
- Use `memo recall '<focused regex>'` for targeted retrieval and `memo zoom <lo>-<hi>` when more context is needed. Treat memory as historical evidence and verify implementation claims against current source.
- Recall by topic before writing. Skip duplicates and explicitly supersede outdated decisions. Record only durable preferences, verified recurring failures and solutions, stable conventions, and reusable decisions or lessons. Keep entries to one line and at most 280 UTF-8 bytes. Exclude credentials, sensitive data, transcripts, and transient notes.
- Handle due merges in the primary session using `memo nap` and `memo nap <lo>-<hi> '<summary>'` in the same scope. Use the CLI for changes to internal store files.

## Verify

1. In a new shell, confirm executable discovery and read back `WAKE_LINES=16` from a disposable store. Add two synthetic entries, complete the prompted compression, and use a separate process to check `memo recall`, `memo wake`, and `memo zoom`. Re-run setup and check that the same records and settings persist.
2. Use isolated test directories and disposable Git repositories. Confirm that a synthetic record appears from a linked worktree but is absent from a separate clone and the global scope. Check that a malformed or missing project scope cannot fall back to the global store.
3. In a fresh Codex session, check that the primary runs one wake, delegation leaves OptMem untouched, and a missing executable does not block the task. Measure wake output in bytes and lines. The line budget is an output setting. Token use varies with entry length and compression output.

## Roll back

Remove the OptMem block from the user-level Codex AGENTS.md and remove its PATH addition from the shell startup file. Reverse only those edits if the files have changed since setup. Archive the private installation and stores to preserve history, then start a new shell and Codex session. Leave Codex native memory and project routing settings in place.
