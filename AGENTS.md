# Chromo

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues for `myntchoc/chromo`. See [the issue tracker guide](docs/agents/issue-tracker.md).

### Triage labels

Chromo uses the five default labels for issue triage. See [the triage label mapping](docs/agents/triage-labels.md).

### Domain docs

Use a single-context layout with `GLOSSARY.md` at the repository root and architectural decision records in `docs/adr/`. See [the domain docs guide](docs/agents/domain.md).

## Local Codex tooling

### OptMem

When setting up OptMem, choosing a project or worktree memory scope, or checking
its behavior in a fresh session, see the [OptMem guide](docs/agents/optmem.md).

### CodeGraph

Register CodeGraph for Codex with `codegraph install --target=codex --location=global`. From the Chromo root, run `codegraph init --yes --local-only` to keep the index out of Git.

When `.codegraph/` exists, use `codegraph_explore` first to locate or understand code. If the MCP tool is unavailable, run `codegraph explore "<symbol or question>"`. Check the index with `codegraph status`. An empty index is expected while Chromo contains only Markdown.

With CodeGraph 1.6.7 or later, opt in to the prompt hook during installation and trust it once with `/hooks` in Codex. The hook runs on `UserPromptSubmit` and adds index context for questions about code structure. See the [CodeGraph prompt hook documentation](https://github.com/colbymchenry/codegraph#codex-prompt-hook).

### RTK

Set up RTK globally for Codex with `rtk init -g --codex`. Run shell commands normally and let the hook condense supported output. If a condensed result is unusable, rerun with `rtk bypass <command>`. From the Chromo root, run `rtk gain --project --history` to verify that RTK processed a command.

### Context7

With Node.js 22.13 or newer, run `npx ctx7@latest setup --codex --mcp --oauth --yes`. This registers the Context7 MCP server globally and installs its documentation rule and skill. Restart Codex, open **Settings → Plugins → MCPs → context7**, and select **Authenticate**. In Codex CLI, run `codex mcp login context7` to sign in. See the [Context7 setup guide](https://context7.com/get-started.md).

Use Context7 for current library and platform documentation. Call `resolve-library-id` first unless you already have the exact library ID, then call `query-docs` with the ID and a focused question. To verify the setup, resolve Next.js to `/vercel/next.js` and fetch its App Router documentation.

### Chromo task routing

pstack owns delivery. When Sol Advisor is available, use
`$sol-advisor:orchestration` for risk-based routing and independent verification
within the pstack workflow. Default to solo. See the
[Chromo routing and verification guide](docs/agents/sol-advisor.md).
