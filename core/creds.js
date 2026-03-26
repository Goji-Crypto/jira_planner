'use strict';

const crypto = require('crypto');

const ALGORITHM  = 'aes-256-gcm';
const KEY_LEN    = 32;
const PBKDF2_IT  = 200_000;
const PBKDF2_DIG = 'sha256';
const SALT_FILE  = require('path').join(__dirname, '../config/.salt');

function loadOrCreateSalt() {
  const fs = require('fs');
  if (fs.existsSync(SALT_FILE)) {
    return fs.readFileSync(SALT_FILE);
  }
  const salt = crypto.randomBytes(32);
  fs.mkdirSync(require('path').dirname(SALT_FILE), { recursive: true });
  fs.writeFileSync(SALT_FILE, salt, { mode: 0o600 });
  return salt;
}

function deriveKey(passphrase) {
  const salt = loadOrCreateSalt();
  return crypto.pbkdf2Sync(passphrase, salt, PBKDF2_IT, KEY_LEN, PBKDF2_DIG);
}

function encrypt(plaintext, key) {
  const iv         = crypto.randomBytes(12);
  const cipher     = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted  = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    encrypted_val: encrypted.toString('base64'),
    iv:            iv.toString('base64'),
    tag:           tag.toString('base64'),
  };
}

function decrypt(encrypted_val, iv, tag, key) {
  const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encrypted_val, 'base64')),
    decipher.final()
  ]);
  return decrypted.toString('utf8');
}

class CredStore {
  constructor(db, passphrase) {
    this.db  = db;
    this.key = deriveKey(passphrase);
  }

  set(name, value, description = '') {
    const { encrypted_val, iv, tag } = encrypt(value, this.key);
    this.db.prepare(`
      INSERT INTO credentials (name, encrypted_val, iv, tag, description, last_rotated)
      VALUES (@name, @encrypted_val, @iv, @tag, @description, datetime('now'))
      ON CONFLICT(name) DO UPDATE SET
        encrypted_val = excluded.encrypted_val,
        iv            = excluded.iv,
        tag           = excluded.tag,
        description   = excluded.description,
        last_rotated  = datetime('now')
    `).run({ name, encrypted_val, iv, tag, description });
  }

  get(name) {
    const row = this.db.prepare(
      'SELECT encrypted_val, iv, tag FROM credentials WHERE name = ?'
    ).get(name);
    if (!row) return null;
    try {
      return decrypt(row.encrypted_val, row.iv, row.tag, this.key);
    } catch {
      throw new Error(`Failed to decrypt credential "${name}". Wrong master key?`);
    }
  }

  has(name) {
    return !!this.db.prepare('SELECT 1 FROM credentials WHERE name = ? LIMIT 1').get(name);
  }

  list() {
    return this.db.prepare(
      'SELECT name, description, last_rotated FROM credentials ORDER BY name'
    ).all();
  }

  delete(name) {
    this.db.prepare('DELETE FROM credentials WHERE name = ?').run(name);
  }
}

module.exports = { CredStore };
