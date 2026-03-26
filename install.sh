#!/usr/bin/env bash
# =============================================================
# install.sh  —  Bootstrap the Goji Crypto planner
#
# Usage:
#   bash install.sh
#
# What it does:
#   1. Verifies prerequisites (Node.js >= 20)
#   2. Installs npm dependencies
#   3. Prompts for all required credentials (masked)
#   4. Stores credentials encrypted in SQLite
# =============================================================

set -euo pipefail

RED=$'\033[0;31m'; GREEN=$'\033[0;32m'; YELLOW=$'\033[1;33m'
CYAN=$'\033[0;36m'; BOLD=$'\033[1m'; RESET=$'\033[0m'

info()    { printf '%s\n' "${CYAN}[info]${RESET}  $*"; }
success() { printf '%s\n' "${GREEN}[ok]${RESET}    $*"; }
warn()    { printf '%s\n' "${YELLOW}[warn]${RESET}  $*"; }
error()   { printf '%s\n' "${RED}[error]${RESET} $*" >&2; exit 1; }
banner()  { printf '\n%s\n\n' "${BOLD}${CYAN}=== $* ===${RESET}"; }

prompt_secret() {
  local prompt_text="$1" varname="$2" value=""
  while [[ -z "$value" ]]; do
    IFS= read -rsp "${CYAN}${prompt_text}:${RESET} " value
    echo
    [[ -z "$value" ]] && warn "Value cannot be empty. Try again."
  done
  printf -v "$varname" '%s' "$value"
}

prompt_plain() {
  local prompt_text="$1" varname="$2" default="${3:-}" value=""
  if [[ -n "$default" ]]; then
    IFS= read -rp "${CYAN}${prompt_text} [${default}]:${RESET} " value
    value="${value:-$default}"
  else
    while [[ -z "$value" ]]; do
      IFS= read -rp "${CYAN}${prompt_text}:${RESET} " value
      [[ -z "$value" ]] && warn "Value cannot be empty."
    done
  fi
  printf -v "$varname" '%s' "$value"
}

prompt_yn() {
  local prompt_text="$1" varname="$2" default="${3:-y}" answer
  IFS= read -rp "${CYAN}${prompt_text} [${default}]:${RESET} " answer
  answer="${answer:-$default}"
  printf -v "$varname" '%s' "${answer,,}"
}

# ── 1. Prerequisites ─────────────────────────────────────────
banner "1 / 4  Prerequisites"

NODE_REQUIRED=20
if command -v node &>/dev/null; then
  NODE_VER=$(node -e 'process.stdout.write(process.versions.node.split(".")[0])')
  if (( NODE_VER >= NODE_REQUIRED )); then
    success "Node.js $NODE_VER"
  else
    error "Node.js >= $NODE_REQUIRED required (found $NODE_VER). Install via: curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt-get install -y nodejs"
  fi
else
  error "Node.js not found. Install via: curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt-get install -y nodejs"
fi

# ── 2. Dependencies ──────────────────────────────────────────
banner "2 / 4  Dependencies"

PLANNER_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$PLANNER_DIR"

info "Installing npm dependencies..."
npm install --loglevel=error
success "Dependencies installed"

# ── 3. Credential collection ─────────────────────────────────
banner "3 / 4  Credential setup"

printf '%s\n' "${YELLOW}All secrets are masked and encrypted with AES-256-GCM.${RESET}"
printf '%s\n\n' "${YELLOW}You will set a master passphrase first.${RESET}"

MASTER_KEY=""
MASTER_KEY_CONFIRM="x"
while [[ "$MASTER_KEY" != "$MASTER_KEY_CONFIRM" ]]; do
  prompt_secret "Set master passphrase (min 12 chars)" MASTER_KEY
  if (( ${#MASTER_KEY} < 12 )); then
    warn "Passphrase too short (min 12 chars). Try again."
    MASTER_KEY=""
    continue
  fi
  prompt_secret "Confirm master passphrase" MASTER_KEY_CONFIRM
  if [[ "$MASTER_KEY" != "$MASTER_KEY_CONFIRM" ]]; then
    warn "Passphrases do not match. Try again."
    MASTER_KEY_CONFIRM="x"
  fi
done
success "Master passphrase set"

echo ""
info "Service credentials..."
echo ""

prompt_plain  "Jira base URL (e.g. https://gojicrypto.atlassian.net)" JIRA_URL
prompt_plain  "Jira email address"                                      JIRA_EMAIL
prompt_secret "Jira API token"                                          JIRA_TOKEN
prompt_plain  "Jira project key (e.g. GOJI)"                           JIRA_PROJECT
prompt_plain  "Jira issue type (e.g. Task, Story)" JIRA_ISSUE_TYPE "Task"

echo ""
prompt_yn "Configure an AI provider API key?" SETUP_AI "y"
AI_PROVIDER="anthropic"
ANTHROPIC_KEY=""
OPENAI_KEY=""
if [[ "$SETUP_AI" == "y" ]]; then
  prompt_plain "Primary AI provider (anthropic / openai)" AI_PROVIDER "anthropic"
  if [[ "$AI_PROVIDER" == "anthropic" ]]; then
    prompt_secret "Anthropic API key" ANTHROPIC_KEY
  else
    prompt_secret "OpenAI API key" OPENAI_KEY
  fi
fi

echo ""
prompt_yn "Configure Slack notifications?" SETUP_SLACK "n"
SLACK_TOKEN=""
SLACK_CHANNEL=""
if [[ "$SETUP_SLACK" == "y" ]]; then
  prompt_plain "Slack webhook URL or bot token" SLACK_TOKEN
  if [[ "$SLACK_TOKEN" != https://hooks.slack.com/* ]]; then
    prompt_plain "Slack channel (e.g. #planning)" SLACK_CHANNEL
  fi
fi

# ── 4. Write to SQLite ───────────────────────────────────────
banner "4 / 4  Initialising database"

mkdir -p "$PLANNER_DIR/data"

export _MASTER_KEY="$MASTER_KEY"
export _JIRA_URL="$JIRA_URL" _JIRA_EMAIL="$JIRA_EMAIL" _JIRA_TOKEN="$JIRA_TOKEN"
export _JIRA_PROJECT="$JIRA_PROJECT" _JIRA_ISSUE_TYPE="$JIRA_ISSUE_TYPE"
export _AI_PROVIDER="$AI_PROVIDER" _ANTHROPIC_KEY="$ANTHROPIC_KEY" _OPENAI_KEY="$OPENAI_KEY"
export _SETUP_SLACK="$SETUP_SLACK" _SLACK_TOKEN="$SLACK_TOKEN" _SLACK_CHANNEL="$SLACK_CHANNEL"

node - <<'SETUP_SCRIPT'
const { getDb, setConfig } = require('./core/db');
const { CredStore }         = require('./core/creds');

const db    = getDb();
const creds = new CredStore(db, process.env._MASTER_KEY);

creds.set('JIRA_URL',       process.env._JIRA_URL,   'Jira base URL');
creds.set('JIRA_EMAIL',     process.env._JIRA_EMAIL, 'Jira account email');
creds.set('JIRA_API_TOKEN', process.env._JIRA_TOKEN, 'Jira API token');

if (process.env._ANTHROPIC_KEY) {
  creds.set('ANTHROPIC_API_KEY', process.env._ANTHROPIC_KEY, 'Anthropic API key');
}
if (process.env._OPENAI_KEY) {
  creds.set('OPENAI_API_KEY', process.env._OPENAI_KEY, 'OpenAI API key');
}
if (process.env._SLACK_TOKEN) {
  creds.set('SLACK_BOT_TOKEN', process.env._SLACK_TOKEN, 'Slack bot token');
  setConfig('slack_channel', process.env._SLACK_CHANNEL || '#planning');
}

setConfig('jira_project_key', process.env._JIRA_PROJECT);
setConfig('jira_issue_type',  process.env._JIRA_ISSUE_TYPE);
setConfig('ai_provider',      process.env._AI_PROVIDER);
setConfig('slack_notify',     process.env._SETUP_SLACK === 'y' ? 'true' : 'false');

console.log('Credentials and config saved.');
SETUP_SCRIPT

unset _MASTER_KEY _JIRA_URL _JIRA_EMAIL _JIRA_TOKEN _JIRA_PROJECT _JIRA_ISSUE_TYPE
unset _AI_PROVIDER _ANTHROPIC_KEY _OPENAI_KEY _SETUP_SLACK _SLACK_TOKEN _SLACK_CHANNEL
unset MASTER_KEY MASTER_KEY_CONFIRM

success "Database initialised"

echo ""
printf '%s\n' "${BOLD}${GREEN}╔══════════════════════════════════════════╗${RESET}"
printf '%s\n' "${BOLD}${GREEN}║   Planner installed successfully          ║${RESET}"
printf '%s\n' "${BOLD}${GREEN}╚══════════════════════════════════════════╝${RESET}"
echo ""
printf '%s\n' "  ${CYAN}Start:${RESET}     node planner.js"
printf '%s\n' "  ${CYAN}History:${RESET}   node planner.js --history"
printf '%s\n' "  ${CYAN}Settings:${RESET}  node planner.js --get"
echo ""
printf '%s\n' "${YELLOW}Your master passphrase is required each time. Store it in a password manager.${RESET}"
echo ""
