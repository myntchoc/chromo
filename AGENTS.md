# Chromo

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues for `myntchoc/chromo`. See [the issue tracker guide](docs/agents/issue-tracker.md).

### Triage labels

Chromo uses the five default labels for issue triage. See [the triage label mapping](docs/agents/triage-labels.md).

### Domain docs

Use a single-context layout with `GLOSSARY.md` at the repository root and architectural decision records in `docs/adr/`. See [the domain docs guide](docs/agents/domain.md).

## Local Codex tooling

### CodeGraph

Register CodeGraph for Codex with `codegraph install --target=codex --location=global`. From the Chromo root, run `codegraph init --yes --local-only` to keep the index out of Git.

When `.codegraph/` exists, use `codegraph_explore` first to locate or understand code. If the MCP tool is unavailable, run `codegraph explore "<symbol or question>"`. Check the index with `codegraph status`. An empty index is expected while Chromo contains only Markdown.

With CodeGraph 1.6.7 or later, opt in to the prompt hook during installation and trust it once with `/hooks` in Codex. The hook runs on `UserPromptSubmit` and adds index context for questions about code structure. See the [CodeGraph prompt hook documentation](https://github.com/colbymchenry/codegraph#codex-prompt-hook).

### RTK

Set up RTK globally for Codex with `rtk init -g --codex`. Run shell commands normally and let the hook condense supported output. If a condensed result is unusable, rerun with `rtk bypass <command>`. From the Chromo root, run `rtk gain --project --history` to verify that RTK processed a command.
