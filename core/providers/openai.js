'use strict';

const { BaseProvider } = require('./base');

const DEFAULT_BASE  = 'https://api.openai.com/v1';
const DEFAULT_MODEL = 'gpt-4o';

class OpenAIProvider extends BaseProvider {
  constructor(opts = {}) {
    super('openai', opts);
    this.apiKey  = opts.apiKey || null;
    this.model   = opts.model || DEFAULT_MODEL;
    this.apiBase = (opts.apiBase || DEFAULT_BASE).replace(/\/+$/, '');
  }

  check() {
    if (!this.apiKey) {
      return { available: false, reason: 'OPENAI_API_KEY not configured' };
    }
    return { available: true };
  }

  async converse(systemPrompt, messages, onDelta) {
    if (!this.apiKey) {
      throw new Error('OpenAI API key not configured. Run: node planner.js --set openai-key <key>');
    }

    const { default: fetch } = await import('node-fetch');

    const apiMessages = [
      { role: 'system', content: systemPrompt },
      ...messages,
    ];

    const body = {
      model:      this.model,
      max_tokens: 4096,
      messages:   apiMessages,
      stream:     true,
    };

    const res = await fetch(`${this.apiBase}/chat/completions`, {
      method:  'POST',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': `Bearer ${this.apiKey}`,
      },
      body:   JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!res.ok) {
      const errBody = await res.text();
      const isRateLimit = res.status === 429;
      if (isRateLimit) {
        throw Object.assign(
          new Error(`OpenAI rate limited: ${res.status}`),
          { isTokenExhausted: true }
        );
      }
      throw new Error(`OpenAI API error: ${res.status} ${errBody.slice(0, 300)}`);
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

        const delta = event.choices?.[0]?.delta?.content;
        if (delta) {
          text += delta;
          if (onDelta) onDelta(delta);
        }

        if (event.usage) {
          inputTokens  = event.usage.prompt_tokens || inputTokens;
          outputTokens = event.usage.completion_tokens || outputTokens;
        }
      }
    }

    return { text, inputTokens, outputTokens };
  }

  estimateCost(inputTokens, outputTokens) {
    const rates = {
      'gpt-4o':      { input: 2.5,  output: 10.0 },
      'gpt-4o-mini': { input: 0.15, output: 0.6  },
      'gpt-4-turbo': { input: 10.0, output: 30.0 },
    };
    const r = rates[this.model] || { input: 2.5, output: 10.0 };
    return (inputTokens * r.input + outputTokens * r.output) / 1_000_000;
  }
}

module.exports = { OpenAIProvider };
