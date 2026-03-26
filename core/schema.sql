-- ============================================================
-- Planner SQLite Schema
-- State for the interactive AI planning tool.
-- ============================================================

PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;

-- ------------------------------------------------------------
-- Credentials (encrypted at rest — shared pattern with dev-agent)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS credentials (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL UNIQUE,
    encrypted_val TEXT NOT NULL,
    iv            TEXT NOT NULL,
    tag           TEXT NOT NULL,
    description   TEXT,
    last_rotated  TEXT DEFAULT (datetime('now')),
    created_at    TEXT DEFAULT (datetime('now'))
);

-- ------------------------------------------------------------
-- Planning sessions
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS plans (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    jira_key        TEXT,
    summary         TEXT,
    structured_plan TEXT,
    conversation    TEXT,
    status          TEXT DEFAULT 'drafting'
                        CHECK(status IN ('drafting','submitted','decomposed','cancelled')),
    token_input     INTEGER DEFAULT 0,
    token_output    INTEGER DEFAULT 0,
    token_cost_usd  REAL DEFAULT 0,
    created_at      TEXT DEFAULT (datetime('now')),
    updated_at      TEXT DEFAULT (datetime('now'))
);

-- ------------------------------------------------------------
-- Notifications log
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notifications (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    event       TEXT NOT NULL,
    channel     TEXT NOT NULL CHECK(channel IN ('slack','console','sound')),
    payload     TEXT,
    status      TEXT DEFAULT 'sent' CHECK(status IN ('sent','failed','skipped')),
    sent_at     TEXT DEFAULT (datetime('now'))
);

-- ------------------------------------------------------------
-- Agent config (runtime settings)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS agent_config (
    key         TEXT PRIMARY KEY,
    value       TEXT NOT NULL,
    updated_at  TEXT DEFAULT (datetime('now'))
);

-- Default config values
INSERT OR IGNORE INTO agent_config (key, value) VALUES
    ('agent_version',           '1.0.0'),
    ('jira_project_key',        ''),
    ('jira_issue_type',         ''),
    ('jira_assignee_identity',  ''),
    ('slack_notify',            'false'),
    ('slack_channel',           ''),
    ('ai_provider',             'anthropic'),
    ('ai_provider_fallback',    'openai'),
    ('anthropic_model',         ''),
    ('openai_model',            ''),
    ('openai_api_base',         '');

-- ------------------------------------------------------------
-- Indexes
-- ------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_plans_status ON plans(status);
CREATE INDEX IF NOT EXISTS idx_plans_jira   ON plans(jira_key);
