'use strict';

const { getConfig } = require('../db');
const { ClaudeCodeProvider } = require('./claude-code');
const { AnthropicProvider }  = require('./anthropic');
const { OpenAIProvider }     = require('./openai');

const PROVIDER_MAP = {
  'claude-code': ClaudeCodeProvider,
  'anthropic':   AnthropicProvider,
  'openai':      OpenAIProvider,
};

const PROVIDER_NAMES = Object.keys(PROVIDER_MAP);

function buildProviderOpts(name, creds) {
  const base = { timeoutMs: 120_000 };

  switch (name) {
    case 'anthropic': {
      const apiKey = creds?.get?.('ANTHROPIC_API_KEY') || process.env.ANTHROPIC_API_KEY || null;
      const model  = getConfig('anthropic_model') || undefined;
      return { ...base, apiKey, ...(model ? { model } : {}) };
    }
    case 'openai': {
      const apiKey  = creds?.get?.('OPENAI_API_KEY') || process.env.OPENAI_API_KEY || null;
      const model   = getConfig('openai_model') || undefined;
      const apiBase = getConfig('openai_api_base') || undefined;
      return { ...base, apiKey, ...(model ? { model } : {}), ...(apiBase ? { apiBase } : {}) };
    }
    case 'claude-code':
    default:
      return base;
  }
}

function createProvider(name, creds) {
  const Ctor = PROVIDER_MAP[name];
  if (!Ctor) throw new Error(`Unknown provider: "${name}". Available: ${PROVIDER_NAMES.join(', ')}`);
  return new Ctor(buildProviderOpts(name, creds));
}

function getProviderChain(creds) {
  const primary   = getConfig('ai_provider', 'anthropic');
  const fallbacks = getConfig('ai_provider_fallback', '')
    .split(',').map(s => s.trim()).filter(s => s && PROVIDER_MAP[s]);

  const chain = [primary, ...fallbacks.filter(f => f !== primary)];
  return chain.map(name => createProvider(name, creds));
}

/**
 * Run a conversation turn through the provider chain with fallback.
 */
async function converseWithFallback(systemPrompt, messages, creds, onDelta) {
  const chain  = getProviderChain(creds);
  const errors = [];

  for (let i = 0; i < chain.length; i++) {
    const provider = chain[i];
    const isLast   = i === chain.length - 1;

    const status = provider.check();
    if (!status.available) {
      errors.push(`${provider.name}: ${status.reason}`);
      if (isLast) break;
      continue;
    }

    try {
      const result = await provider.converse(systemPrompt, messages, onDelta);
      return { ...result, provider: provider.name, estimateCost: provider.estimateCost.bind(provider) };
    } catch (err) {
      errors.push(`${provider.name}: ${err.message}`);
      if (err.isTokenExhausted && !isLast) continue;
      if (!isLast) continue;
      throw err;
    }
  }

  throw new Error(`All providers exhausted.\n${errors.map((e, i) => `  ${i + 1}. ${e}`).join('\n')}`);
}

function getProviderStatus(creds) {
  const primary   = getConfig('ai_provider', 'anthropic');
  const fallbacks = getConfig('ai_provider_fallback', '');
  return PROVIDER_NAMES.map(name => {
    const provider = createProvider(name, creds);
    const status   = provider.check();
    return {
      name,
      available: status.available,
      reason:    status.reason || null,
      role:      name === primary ? 'primary' : fallbacks.includes(name) ? 'fallback' : 'disabled',
    };
  });
}

module.exports = {
  PROVIDER_NAMES,
  createProvider,
  getProviderChain,
  converseWithFallback,
  getProviderStatus,
};
