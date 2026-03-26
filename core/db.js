'use strict';

const path    = require('path');
const fs      = require('fs');
const Database = require('better-sqlite3');

const DB_DIR  = path.join(__dirname, '../data');
const DB_PATH = path.join(DB_DIR, 'planner.db');
const SCHEMA  = path.join(__dirname, 'schema.sql');

let _db = null;

function getDb() {
  if (_db) return _db;

  fs.mkdirSync(DB_DIR, { recursive: true, mode: 0o700 });

  _db = new Database(DB_PATH, { verbose: null });

  _db.pragma('journal_mode = WAL');
  _db.pragma('foreign_keys = ON');
  _db.pragma('synchronous = NORMAL');

  const schema = fs.readFileSync(SCHEMA, 'utf8');
  _db.exec(schema);

  return _db;
}

function getConfig(key, fallback = null) {
  const db  = getDb();
  const row = db.prepare('SELECT value FROM agent_config WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function setConfig(key, value) {
  getDb().prepare(`
    INSERT INTO agent_config (key, value, updated_at)
    VALUES (?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
  `).run(key, String(value));
}

module.exports = { getDb, getConfig, setConfig, DB_PATH };
