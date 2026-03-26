# Planner

Interactive AI planning tool for Goji Crypto. Collaborate with AI to build structured Jira stories, then submit and decompose them into sub-tasks.

## Prerequisites

- Node.js >= 20
- Jira Cloud with API token
- At least one AI provider API key (Anthropic or OpenAI)
- (Optional) Slack webhook for notifications

## Install

```bash
bash install.sh
```

The setup script installs npm dependencies, then prompts for all credentials (masked input, AES-256-GCM encrypted in SQLite).

If you already have credentials configured (e.g. shared database with dev-agent), skip to **Start**.

## Start

```bash
node planner.js
```

Your **master passphrase** is required on every start. It derives the encryption key at runtime and is never stored. Keep it in a password manager.

## Usage

```bash
node planner.js                          # Interactive planning session
node planner.js --submit <id>            # Submit a saved plan to Jira
node planner.js --decompose <JIRA-KEY>   # Break a story into sub-tasks
node planner.js --resume <id>            # Resume an unfinished session
node planner.js --history                # List past planning sessions
node planner.js --providers              # Show AI provider status
node planner.js --get                    # Show all current settings
node planner.js --get <key>              # Show a single setting
node planner.js --set <key> <value>      # Update a credential or config
node planner.js --set                    # List all settable keys
node planner.js --logout                 # Clear cached passphrase
```

### Interactive commands

Inside a planning session:

| Command | Action |
|---|---|
| `/preview` | Show the current structured plan |
| `/submit` | Submit the plan to Jira as a story |
| `/decompose` | Submit and immediately decompose into sub-tasks |
| `/save` | Save the session as a draft (resume later) |

## Settings

Use `--set` and `--get` to manage credentials and config without re-running `install.sh`.

### Credentials (encrypted)

| Key | Description |
|---|---|
| `jira-url` | Jira base URL (e.g. `https://gojicrypto.atlassian.net`) |
| `jira-email` | Jira account email |
| `jira-token` | Jira API token |
| `slack` | Slack webhook URL or bot token |
| `anthropic-key` | Anthropic API key |
| `openai-key` | OpenAI API key |

### Config (plain text)

| Key | Description | Default |
|---|---|---|
| `jira-project` | Jira project key | — |
| `jira-issue-type` | Issue type for stories (e.g. Task, Story) | auto-detect |
| `jira-assignee` | Jira assignee (account ID or email) | — |
| `ai-provider` | Primary AI provider: `anthropic` \| `openai` \| `claude-code` | `anthropic` |
| `ai-fallback` | Fallback providers (comma-separated) | — |
| `anthropic-model` | Anthropic model override | `claude-sonnet-4-20250514` |
| `openai-model` | OpenAI model override | `gpt-4o` |
| `openai-api-base` | OpenAI-compatible API base URL | — |
| `slack-channel` | Slack channel (for bot token mode) | — |
| `slack-notify` | Enable Slack notifications | `false` |

### Examples

```bash
node planner.js --set jira-project GOJI
node planner.js --set jira-issue-type Task
node planner.js --set ai-provider anthropic
node planner.js --set ai-fallback openai
node planner.js --get jira-url
node planner.js --get
```

## Project structure

```
planner/
├── planner.js              Main entry point + CLI
├── install.sh              Setup script
├── package.json
│
├── core/
│   ├── schema.sql          SQLite schema
│   ├── db.js               Database connection + config helpers
│   ├── creds.js            AES-256-GCM credential store
│   └── providers/          AI provider abstraction
│       ├── index.js        Provider chain + fallback logic
│       ├── base.js         Base provider class
│       ├── anthropic.js    Anthropic Messages API
│       ├── openai.js       OpenAI Chat Completions API
│       └── claude-code.js  Claude Code CLI wrapper
│
├── modules/
│   ├── jira.js             Jira REST API (create stories, sub-tasks, labels)
│   ├── decomposer.js       Break stories into sub-tasks via AI
│   ├── conversation.js     Multi-turn AI planning conversation
│   ├── plan-builder.js     Structured plan validation + rendering
│   ├── console-plan.js     Terminal UI (prompts, formatting)
│   └── notify.js           Slack notifications
│
├── config/                 Runtime config (.salt — never commit)
└── data/                   SQLite database (planner.db — never commit)
```

## Security

- Master passphrase is **never stored** anywhere
- Credentials are AES-256-GCM encrypted with PBKDF2 key derivation
- `config/.salt` is machine-specific (600 permissions) — never commit
- Secrets are passed to child processes via environment variables, never CLI args

## Workflow

```
Interactive session → Structured plan → Submit to Jira → Decompose into sub-tasks
                          ↓
                     Save as draft → Resume later
```

Plans are stored locally in SQLite. On submit, a Jira story is created with the `ai_planned` label. Decomposing creates sub-tasks with dependency links and the `ai_pending` label, ready for the dev-agent to pick up.
