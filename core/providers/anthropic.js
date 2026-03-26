'use strict';

const { BaseProvider } = require('./base');

const API_BASE      = 'https://api.anthropic.com/v1';
const DEFAULT_MODEL = 'claude-sonnet-4-20250514';

class AnthropicProvider extends BaseProvider {
  constructor(opts = {}) {
    super('anthropic', opts);
    this.apiKey = opts.apiKey || null;
    this.model  = opts.model || DEFAULT_MODEL;
  }

  check() {
    if (!this.apiKey) {
      return { available: false, reason: 'ANTHROPIC_API_KEY not configured' };
    }
    return { available: true };
  }

  async converse(systemPrompt, messages, onDelta) {
    if (!this.apiKey) {
      throw new Error('Anthropic API key not configured. Run: node planner.js --set anthropic-key <key>');
    }

    const { default: fetch } = await import('node-fetch');

    const body = {
      model:      this.model,
      max_tokens: 4096,
      system:     systemPrompt,
      messages,
      stream:     true,
    };

    const res = await fetch(`${API_BASE}/messages`, {
      method:  'POST',
      headers: {
        'Content-Type':      'application/json',
        'x-api-key':         this.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body:    JSON.stringify(body),
      signal:  AbortSignal.timeout(this.timeoutMs),
    });

    if (!res.ok) {
      const errBody = await res.text();
      const isRateLimit = res.status === 429 || errBody.includes('rate_limit');
      if (isRateLimit) {
        throw Object.assign(
          new Error(`Anthropic rate limited: ${res.status}`),
          { isTokenExhausted: true }
        );
      }
      throw new Error(`Anthropic API error: ${res.status} ${errBody.slice(0, 300)}`);
    }

    let text         = '';
    let inputTokens  = 0;
    let outputTokens = 0;
    let buffer       = '';

    for await (const chunk of res.body) {
      buffer += chunk.toString();
      const parts = buffer.split('\n');
      buffer = parts.pop();

      for (const line of parts) {
        if (!line.startsWith('data: ')) continue;
        const raw = line.slice(6).trim();
        if (!raw || raw === '[DONE]') continue;

        let event;
        try { event = JSON.parse(raw); } catch { continue; }

        if (event.type === 'message_start') {
          inputTokens = event.message?.usage?.input_tokens || 0;
        } else if (event.type === 'content_block_delta' && event.delta?.text) {
          text += event.delta.text;
          if (onDelta) onDelta(event.delta.text);
        } else if (event.type === 'message_delta') {
          outputTokens = event.usage?.output_tokens || outputTokens;
        }
      }
    }

    return { text, inputTokens, outputTokens };
  }

  estimateCost(inputTokens, outputTokens) {
    const rates = {
      'claude-sonnet-4-20250514':  { input: 3.0,  output: 15.0 },
      'claude-opus-4-20250514':    { input: 15.0, output: 75.0 },
      'claude-3-5-haiku-20241022': { input: 1.0,  output: 5.0  },
    };
    const r = rates[this.model] || { input: 3.0, output: 15.0 };
    return (inputTokens * r.input + outputTokens * r.output) / 1_000_000;
  }
}

module.exports = { AnthropicProvider };
