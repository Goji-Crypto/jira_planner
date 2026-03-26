'use strict';

class BaseProvider {
  constructor(name, opts = {}) {
    this.name = name;
    this.timeoutMs = opts.timeoutMs || 120_000;
  }

  /**
   * Multi-turn conversation — the primary mode for the planner.
   * @param {string}   systemPrompt - System instructions
   * @param {Array}    messages      - [{role, content}, ...] conversation history
   * @param {Function} [onDelta]    - Streaming callback: (text) => void
   * @returns {Promise<{text: string, inputTokens: number, outputTokens: number}>}
   */
  async converse(systemPrompt, messages, onDelta) {
    throw new Error(`Provider "${this.name}" has not implemented converse()`);
  }

  /**
   * One-shot prompt (for plan extraction / decomposition).
   * Default implementation delegates to converse().
   */
  async prompt(systemPrompt, userMessage, onDelta) {
    return this.converse(systemPrompt, [{ role: 'user', content: userMessage }], onDelta);
  }

  /**
   * Check whether this provider is available.
   * @returns {{ available: boolean, reason?: string }}
   */
  check() {
    return { available: false, reason: 'Not implemented' };
  }

  get label() {
    return `[${this.name}]`;
  }
}

module.exports = { BaseProvider };
