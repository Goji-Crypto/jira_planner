'use strict';

const { BaseProvider } = require('./base');

class ClaudeCodeProvider extends BaseProvider {
  constructor(opts = {}) {
    super('claude-code', opts);
  }

  check() {
    try {
      const { execSync } = require('child_process');
      execSync('which claude', { encoding: 'utf8', stdio: 'pipe' });
      return { available: true };
    } catch {
      return { available: false, reason: 'claude CLI not found in PATH' };
    }
  }

  async converse(systemPrompt, messages, onDelta) {
    const { spawnSync } = require('child_process');

    const lastUser = messages.filter(m => m.role === 'user').pop();
    const prompt   = `${systemPrompt}\n\n${lastUser?.content || ''}`;

    const result = spawnSync('claude', ['--print', '--output-format', 'text', prompt], {
      encoding: 'utf8',
      timeout:  this.timeoutMs,
      env:      { ...process.env },
    });

    if (result.error) {
      throw new Error(`Claude CLI failed: ${result.error.message}`);
    }
    if (result.status !== 0) {
      throw new Error(`Claude CLI exit ${result.status}: ${result.stderr || '(no stderr)'}`);
    }

    const text = result.stdout || '';
    if (onDelta) onDelta(text);

    return { text, inputTokens: 0, outputTokens: 0 };
  }

  estimateCost() { return 0; }
}

module.exports = { ClaudeCodeProvider };
