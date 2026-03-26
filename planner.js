#!/usr/bin/env node
'use strict';

/**
 * planner.js  —  Interactive AI planning tool
 *
 * Usage:
 *   node planner.js                          # Interactive planning session
 *   node planner.js --decompose <JIRA-KEY>   # Break a story into sub-tasks
 *   node planner.js --submit <id>            # Submit a saved plan to Jira
 *   node planner.js --resume <id>            # Resume an unfinished session
 *   node planner.js --history                # List past planning sessions
 *   node planner.js --providers              # Show AI provider status
 *   node planner.js --set <key> <value>      # Update a credential or config
 *   node planner.js --get <key>              # Show current value
 *   node planner.js --get                    # Show all current values
 *   node planner.js --set                    # List all settable keys
 *   node planner.js --logout                 # Clear cached passphrase
 */

const fs   = require('fs');
const path = require('path');
const os   = require('os');

const { getDb, getConfig, setConfig } = require('./core/db');
const { CredStore }                   = require('./core/creds');
const { PlanConversation }            = require('./modules/conversation');
const { validatePlan, renderPlan }    = require('./modules/plan-builder');
const { decompose }                   = require('./modules/decomposer');
const { createStory, applyLabel }     = require('./modules/jira');
const { notifyPlanSubmitted, notifyPlanDecomposed } = require('./modules/notify');
const {
  showWelcome, promptUser, startAssistantResponse,
  endAssistantResponse, confirmSubmit, showHistory,
  showProviders, getChalk,
} = require('./modules/console-plan');

// ----------------------------------------------------------------
// Session cache
// ----------------------------------------------------------------

const SESSION_DIR  = process.env.XDG_RUNTIME_DIR || `/tmp/.planner-${os.userInfo().uid}`;
const SESSION_FILE = path.join(SESSION_DIR, 'session');

function loadSession() {
  try { return fs.readFileSync(SESSION_FILE, 'utf8'); } catch { return null; }
}

function saveSession(passphrase) {
  fs.mkdirSync(SESSION_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(SESSION_FILE, passphrase, { mode: 0o600 });
}

function clearSession() {
  try { fs.unlinkSync(SESSION_FILE); } catch { /* already gone */ }
}

// ----------------------------------------------------------------
// Settable keys
// ----------------------------------------------------------------

const SETTABLE_KEYS = {
  'jira-url':       { type: 'cred',   key: 'JIRA_URL',          desc: 'Jira base URL (e.g. https://gojicrypto.atlassian.net)' },
  'jira-email':     { type: 'cred',   key: 'JIRA_EMAIL',        desc: 'Jira account email' },
  'jira-token':     { type: 'cred',   key: 'JIRA_API_TOKEN',    desc: 'Jira API token' },
  'slack':          { type: 'cred',   key: 'SLACK_BOT_TOKEN',   desc: 'Slack webhook URL or bot token' },
  'anthropic-key':  { type: 'cred',   key: 'ANTHROPIC_API_KEY', desc: 'Anthropic API key' },
  'openai-key':     { type: 'cred',   key: 'OPENAI_API_KEY',    desc: 'OpenAI API key' },

  'jira-project':   { type: 'config', key: 'jira_project_key',       desc: 'Jira project key (e.g. GOJI)' },
  'jira-issue-type': { type: 'config', key: 'jira_issue_type',       desc: 'Issue type name for stories (e.g. Task, Story)' },
  'jira-assignee':  { type: 'config', key: 'jira_assignee_identity', desc: 'Jira assignee (account ID or email)' },
  'slack-channel':  { type: 'config', key: 'slack_channel',          desc: 'Slack channel' },
  'slack-notify':   { type: 'config', key: 'slack_notify',           desc: 'Enable Slack notifications (true/false)' },
  'ai-provider':    { type: 'config', key: 'ai_provider',            desc: 'Primary AI provider: anthropic | openai | claude-code' },
  'ai-fallback':    { type: 'config', key: 'ai_provider_fallback',   desc: 'Fallback providers (comma-separated)' },
  'anthropic-model': { type: 'config', key: 'anthropic_model',       desc: 'Anthropic model override' },
  'openai-model':    { type: 'config', key: 'openai_model',          desc: 'OpenAI model override' },
  'openai-api-base': { type: 'config', key: 'openai_api_base',       desc: 'OpenAI-compatible API base URL' },
};

function printSettableKeys() {
  console.log('\n\x1b[1m\x1b[36m  Settable keys\x1b[0m\n');
  console.log('  \x1b[1mCredentials (encrypted):\x1b[0m');
  for (const [name, e] of Object.entries(SETTABLE_KEYS)) {
    if (e.type === 'cred') console.log(`    \x1b[36m${name.padEnd(18)}\x1b[0m ${e.desc}`);
  }
  console.log('\n  \x1b[1mConfig (plain):\x1b[0m');
  for (const [name, e] of Object.entries(SETTABLE_KEYS)) {
    if (e.type === 'config') console.log(`    \x1b[36m${name.padEnd(18)}\x1b[0m ${e.desc}`);
  }
  console.log('');
}

// ----------------------------------------------------------------
// Master key prompt (masked input)
// ----------------------------------------------------------------

function promptMasterKey() {
  return new Promise((resolve) => {
    if (process.env.AGENT_MASTER_KEY) {
      resolve(process.env.AGENT_MASTER_KEY);
      return;
    }
    const cached = loadSession();
    if (cached) {
      console.log('\x1b[36m[session]\x1b[0m Using cached passphrase. Run --logout to clear.');
      resolve(cached);
      return;
    }

    process.stdout.write('\x1b[36mMaster passphrase:\x1b[0m ');
    let val = '';
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');

    process.stdin.on('data', function handler(ch) {
      if (ch === '\u0003') {
        process.stdin.setRawMode(false);
        process.stdin.pause();
        process.stdin.removeListener('data', handler);
        process.stdout.write('\n');
        process.exit(0);
      } else if (ch === '\n' || ch === '\r') {
        process.stdin.setRawMode(false);
        process.stdin.pause();
        process.stdin.removeListener('data', handler);
        process.stdout.write('\n');
        resolve(val);
      } else if (ch === '\u007f') {
        val = val.slice(0, -1);
      } else {
        val += ch;
        process.stdout.write('*');
      }
    });
  });
}

// ----------------------------------------------------------------
// Interactive planning session
// ----------------------------------------------------------------

async function runPlanningSession(creds, resumeId = null) {
  const c = await getChalk();
  const version = getConfig('agent_version', '1.0.0');

  await showWelcome(version);

  let conv;
  if (resumeId) {
    conv = PlanConversation.resume(resumeId, creds);
    console.log(c.cyan(`  Resuming session #${resumeId} (${conv.messages.length} messages)\n`));

    // Replay last assistant message for context
    const lastAssistant = [...conv.messages].reverse().find(m => m.role === 'assistant');
    if (lastAssistant) {
      console.log(c.cyan('AI: ') + lastAssistant.content);
      console.log('');
    }
  } else {
    conv = new PlanConversation(creds);
  }

  let currentPlan = null;

  while (true) {
    const input = await promptUser();
    if (!input) continue;

    // ── Commands ──────────────────────────────────────────────────
    if (input === '/quit' || input === '/q') {
      console.log(c.gray(`\n  Session #${conv.planId} saved as draft.\n`));
      break;
    }

    if (input === '/help' || input === '/h') {
      await showWelcome(version);
      continue;
    }

    if (input === '/save') {
      console.log(c.green(`\n  Session #${conv.planId} saved. Resume with: node planner.js --resume ${conv.planId}\n`));
      continue;
    }

    if (input === '/plan' || input === '/preview' || input === '/submit' || input === '/decompose') {
      // Extract structured plan
      if (!currentPlan || input !== '/preview') {
        console.log(c.gray('\n  Extracting structured plan...\n'));

        await startAssistantResponse();
        try {
          currentPlan = await conv.extractPlan((delta) => process.stdout.write(delta));
        } catch (err) {
          console.error(c.red(`\n\n  Failed to extract plan: ${err.message}\n`));
          continue;
        }
        await endAssistantResponse(conv.totalInput, conv.totalOutput);
      }

      const { valid, plan, errors } = validatePlan(currentPlan);

      if (errors.length) {
        console.log(c.yellow(`\n  Validation issues:`));
        for (const e of errors) console.log(c.yellow(`    · ${e}`));
        if (!valid) {
          console.log(c.yellow('  Keep chatting to fill in the gaps, then try /plan again.\n'));
          continue;
        }
      }

      currentPlan = plan;
      console.log(renderPlan(plan, c));

      // Save structured plan to DB
      getDb().prepare(`
        UPDATE plans SET summary = ?, structured_plan = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(plan.summary, JSON.stringify(plan), conv.planId);

      if (input === '/preview') continue;

      // Confirm action
      const wantSubmit    = input === '/submit' || input === '/decompose';
      const wantDecompose = input === '/decompose';

      const action = wantSubmit ? (wantDecompose ? 'd' : 's') : await confirmSubmit(plan, c);

      if (action === 'e') continue;
      if (action === 'q') {
        console.log(c.gray(`\n  Session #${conv.planId} saved as draft.\n`));
        break;
      }

      // Submit to Jira
      if (action === 's' || action === 'd') {
        console.log(c.gray('\n  Submitting to Jira...\n'));
        try {
          const created = await createStory(plan, creds);
          const jiraKey = created.key;

          getDb().prepare(`
            UPDATE plans
            SET jira_key = ?, status = 'submitted',
                token_cost_usd = ?, updated_at = datetime('now')
            WHERE id = ?
          `).run(jiraKey, conv.totalInput + conv.totalOutput, conv.planId);

          console.log(c.green(`  Story created: ${jiraKey} — ${plan.summary}`));

          const jiraUrl = creds.get('JIRA_URL') || '';
          if (jiraUrl) console.log(c.gray(`  ${jiraUrl}/browse/${jiraKey}`));

          try { await notifyPlanSubmitted(jiraKey, plan.summary, creds); } catch { /* non-fatal */ }

          // Decompose if requested
          if (action === 'd') {
            console.log(c.gray('\n  Decomposing into sub-tasks...\n'));
            const { subTasks } = await decompose(jiraKey, creds, (msg) => console.log(c.gray(`  ${msg}`)));
            console.log(c.green(`\n  ${subTasks.length} sub-task(s) created under ${jiraKey}.`));
            try { await notifyPlanDecomposed(jiraKey, subTasks.length, creds); } catch { /* non-fatal */ }
          }

          console.log('');
        } catch (err) {
          console.error(c.red(`\n  Jira submission failed: ${err.message}\n`));
          continue;
        }
        break;
      }

      continue;
    }

    // ── Regular conversation turn ─────────────────────────────────
    await startAssistantResponse();
    try {
      const result = await conv.send(input, (delta) => process.stdout.write(delta));
      await endAssistantResponse(result.inputTokens, result.outputTokens);
    } catch (err) {
      console.error(c.red(`\n\n  AI error: ${err.message}\n`));
    }
  }
}

// ----------------------------------------------------------------
// Main
// ----------------------------------------------------------------

async function main() {
  const args  = process.argv.slice(2);
  const flags = new Set(args);

  const version = getConfig('agent_version', '1.0.0');
  console.log('\n\x1b[1m\x1b[36m  Planner  v' + version + '\x1b[0m\n');

  // ── --logout ──────────────────────────────────────────────────
  if (flags.has('--logout')) {
    clearSession();
    console.log('\x1b[32m[session]\x1b[0m Session cleared.');
    return;
  }

  // Auth
  const masterKey = await promptMasterKey();
  const db        = getDb();
  let creds;
  try {
    creds = new CredStore(db, masterKey);
    // Verify passphrase works (if any creds exist)
    if (creds.has('JIRA_API_TOKEN')) creds.get('JIRA_API_TOKEN');
  } catch {
    clearSession();
    console.error('\x1b[31m[auth]\x1b[0m Invalid master passphrase.');
    process.exit(1);
  }
  saveSession(masterKey);
  console.log('\x1b[32m[auth]\x1b[0m Credentials unlocked.\n');

  // ── --set <key> <value> ────────────────────────────────────────
  if (flags.has('--set')) {
    const setIdx = args.indexOf('--set');
    const setKey = args[setIdx + 1];
    const setVal = args[setIdx + 2];

    if (!setKey) { printSettableKeys(); return; }

    const entry = SETTABLE_KEYS[setKey];
    if (!entry) {
      console.error(`\x1b[31m[error]\x1b[0m Unknown key: "${setKey}"`);
      printSettableKeys();
      process.exit(1);
    }
    if (!setVal) {
      console.error(`\x1b[31m[error]\x1b[0m Missing value. Usage: node planner.js --set ${setKey} <value>`);
      process.exit(1);
    }

    if (entry.type === 'cred') {
      creds.set(entry.key, setVal, entry.desc);
      console.log(`\x1b[32m[ok]\x1b[0m Credential \x1b[36m${setKey}\x1b[0m updated.`);
    } else {
      setConfig(entry.key, setVal);
      console.log(`\x1b[32m[ok]\x1b[0m Config \x1b[36m${setKey}\x1b[0m set to: ${setVal}`);
    }
    return;
  }

  // ── --get <key> ───────────────────────────────────────────────
  if (flags.has('--get')) {
    const getIdx = args.indexOf('--get');
    const getKey = args[getIdx + 1];

    if (!getKey) {
      console.log('\n\x1b[1m\x1b[36m  Current settings\x1b[0m\n');
      console.log('  \x1b[1mCredentials (encrypted):\x1b[0m');
      for (const [name, e] of Object.entries(SETTABLE_KEYS)) {
        if (e.type !== 'cred') continue;
        let val;
        try { val = creds.get(e.key); } catch { val = null; }
        const display = val
          ? (val.length > 8 ? val.slice(0, 4) + '***' + val.slice(-4) : '****')
          : '\x1b[33m(not set)\x1b[0m';
        console.log(`    \x1b[36m${name.padEnd(18)}\x1b[0m ${display}`);
      }
      console.log('\n  \x1b[1mConfig:\x1b[0m');
      for (const [name, e] of Object.entries(SETTABLE_KEYS)) {
        if (e.type !== 'config') continue;
        const val = getConfig(e.key);
        const display = val || '\x1b[33m(not set)\x1b[0m';
        console.log(`    \x1b[36m${name.padEnd(18)}\x1b[0m ${display}`);
      }
      console.log('');
      return;
    }

    const entry = SETTABLE_KEYS[getKey];
    if (!entry) {
      console.error(`\x1b[31m[error]\x1b[0m Unknown key: "${getKey}"`);
      process.exit(1);
    }

    if (entry.type === 'cred') {
      const val = creds.get(entry.key);
      if (!val) {
        console.log(`\x1b[36m${getKey}\x1b[0m: \x1b[33m(not set)\x1b[0m`);
      } else {
        const masked = val.length > 8 ? val.slice(0, 4) + '***' + val.slice(-4) : '****';
        console.log(`\x1b[36m${getKey}\x1b[0m: ${masked}`);
      }
    } else {
      const val = getConfig(entry.key);
      console.log(`\x1b[36m${getKey}\x1b[0m: ${val || '\x1b[33m(not set)\x1b[0m'}`);
    }
    return;
  }

  // ── --providers ───────────────────────────────────────────────
  if (flags.has('--providers')) {
    const { getProviderStatus } = require('./core/providers');
    await showProviders(getProviderStatus(creds));
    return;
  }

  // ── --history ─────────────────────────────────────────────────
  if (flags.has('--history')) {
    const plans = db.prepare(`
      SELECT id, jira_key, summary, status, created_at, updated_at
      FROM plans ORDER BY updated_at DESC LIMIT 30
    `).all();
    await showHistory(plans);
    return;
  }

  // ── --submit <plan-id> ──────────────────────────────────────────
  if (flags.has('--submit')) {
    const idx    = args.indexOf('--submit');
    const planId = parseInt(args[idx + 1], 10);
    if (isNaN(planId)) {
      console.error('\x1b[31m[error]\x1b[0m Usage: node planner.js --submit <plan-id>');
      process.exit(1);
    }

    const row = db.prepare('SELECT id, structured_plan, summary, status FROM plans WHERE id = ?').get(planId);
    if (!row) {
      console.error(`\x1b[31m[error]\x1b[0m Plan #${planId} not found.`);
      process.exit(1);
    }
    if (!row.structured_plan) {
      console.error(`\x1b[31m[error]\x1b[0m Plan #${planId} has no structured plan data.`);
      process.exit(1);
    }

    const c    = await getChalk();
    const plan = JSON.parse(row.structured_plan);

    console.log(c.gray(`  Submitting plan #${planId}: ${plan.summary || row.summary || '(untitled)'}...\n`));

    try {
      const created = await createStory(plan, creds);
      const jiraKey = created.key;

      db.prepare(`
        UPDATE plans
        SET jira_key = ?, status = 'submitted', updated_at = datetime('now')
        WHERE id = ?
      `).run(jiraKey, planId);

      console.log(c.green(`  Story created: ${jiraKey} — ${plan.summary}`));
      const jiraUrl = creds.get('JIRA_URL') || '';
      if (jiraUrl) console.log(c.gray(`  ${jiraUrl}/browse/${jiraKey}`));
      try { await notifyPlanSubmitted(jiraKey, plan.summary, creds); } catch { /* non-fatal */ }
      console.log('');
    } catch (err) {
      console.error(`\x1b[31m[error]\x1b[0m Jira submission failed: ${err.message}`);
      process.exit(1);
    }
    return;
  }

  // ── --decompose <JIRA-KEY> ────────────────────────────────────
  if (flags.has('--decompose')) {
    const idx     = args.indexOf('--decompose');
    const jiraKey = args[idx + 1];
    if (!jiraKey) {
      console.error('\x1b[31m[error]\x1b[0m Usage: node planner.js --decompose GOJI-123');
      process.exit(1);
    }

    const c = await getChalk();
    console.log(c.gray(`  Decomposing ${jiraKey}...\n`));

    try {
      const { subTasks, story } = await decompose(jiraKey, creds, (msg) => console.log(c.gray(`  ${msg}`)));
      console.log(c.green(`\n  ${subTasks.length} sub-task(s) created under ${jiraKey}.`));
      for (const st of subTasks) {
        console.log(c.gray(`    ${st.key} — [Step ${st.step.order}] ${st.step.description.slice(0, 60)}`));
      }
      try { await notifyPlanDecomposed(jiraKey, subTasks.length, creds); } catch { /* non-fatal */ }
      console.log('');
    } catch (err) {
      console.error(`\x1b[31m[error]\x1b[0m Decomposition failed: ${err.message}`);
      process.exit(1);
    }
    return;
  }

  // ── --resume <id> ─────────────────────────────────────────────
  let resumeId = null;
  if (flags.has('--resume')) {
    const idx = args.indexOf('--resume');
    resumeId  = parseInt(args[idx + 1], 10);
    if (isNaN(resumeId)) {
      console.error('\x1b[31m[error]\x1b[0m Usage: node planner.js --resume <plan-id>');
      process.exit(1);
    }
  }

  // ── Interactive planning session ──────────────────────────────
  await runPlanningSession(creds, resumeId);

  db.close();
}

main().catch(err => {
  console.error('\x1b[31m[fatal]\x1b[0m', err.message);
  console.error(err.stack);
  process.exit(1);
});
