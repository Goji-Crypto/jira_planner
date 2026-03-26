'use strict';

const readline = require('readline');

let chalk;
async function getChalk() {
  if (!chalk) chalk = (await import('chalk')).default;
  return chalk;
}

function hr(char = '─', len = 60) { return char.repeat(len); }

function ask(question) {
  return new Promise((resolve) => {
    const iface = readline.createInterface({
      input:  process.stdin,
      output: process.stdout,
    });
    iface.question(question, (answer) => {
      iface.close();
      resolve(answer.trim());
    });
  });
}

// ----------------------------------------------------------------
// Welcome banner
// ----------------------------------------------------------------

async function showWelcome(version) {
  const c = await getChalk();
  console.log('');
  console.log(hr('═'));
  console.log(c.bold.cyan('  Planner') + c.gray(` v${version}`));
  console.log(c.gray('  Interactive AI planning tool'));
  console.log(hr('═'));
  console.log('');
  console.log(c.gray('  Commands:'));
  console.log(c.gray('    /plan      — extract structured plan from conversation'));
  console.log(c.gray('    /submit    — extract plan + submit to Jira'));
  console.log(c.gray('    /decompose — extract + submit + break into sub-tasks'));
  console.log(c.gray('    /preview   — show current plan preview'));
  console.log(c.gray('    /save      — save session for later'));
  console.log(c.gray('    /help      — show this help'));
  console.log(c.gray('    /quit      — exit'));
  console.log('');
  console.log(c.cyan('  Describe what you want to plan, or say hello to get started.'));
  console.log('');
}

// ----------------------------------------------------------------
// Chat input
// ----------------------------------------------------------------

async function promptUser() {
  const c = await getChalk();
  const input = await ask(c.green('You: '));
  return input;
}

// ----------------------------------------------------------------
// AI response display (streamed)
// ----------------------------------------------------------------

async function startAssistantResponse() {
  const c = await getChalk();
  process.stdout.write(c.cyan('\nAI: '));
}

async function endAssistantResponse(inputTokens, outputTokens) {
  const c   = await getChalk();
  const fmt = n => n.toLocaleString('en-US');
  if (inputTokens || outputTokens) {
    console.log(c.gray(`\n     [${fmt(inputTokens)} in + ${fmt(outputTokens)} out]`));
  }
  console.log('');
}

// ----------------------------------------------------------------
// Plan submission confirmation
// ----------------------------------------------------------------

async function confirmSubmit(plan, chalk) {
  const c = chalk || await getChalk();

  console.log('');
  console.log(hr('═'));
  console.log(c.gray('  [s]ubmit to Jira  [e]dit (keep chatting)  [d]ecompose now  [q]uit'));
  console.log(hr('═'));
  console.log('');

  while (true) {
    const input = await ask(c.cyan('Action (s/e/d/q): '));
    if (['s', 'e', 'd', 'q'].includes(input)) return input;
    console.log(c.yellow('  Please enter s, e, d, or q.'));
  }
}

// ----------------------------------------------------------------
// History display
// ----------------------------------------------------------------

async function showHistory(plans) {
  const c = await getChalk();

  console.log('');
  console.log(hr('═'));
  console.log(c.bold.cyan('  Planning History'));
  console.log(hr('═'));

  if (!plans.length) {
    console.log(c.gray('  No planning sessions found.'));
    console.log(hr('═'));
    console.log('');
    return;
  }

  console.log(c.bold(
    `  ${'#'.padEnd(4)}  ${'ID'.padEnd(5)}  ${'Status'.padEnd(12)}  ${'Jira'.padEnd(12)}  ${'Created'.padEnd(17)}  Summary`
  ));
  console.log(hr());

  for (let i = 0; i < plans.length; i++) {
    const p   = plans[i];
    const num = String(i + 1).padEnd(4);
    const id  = String(p.id).padEnd(5);
    const st  = (p.status || '').padEnd(12);
    const key = (p.jira_key || '—').padEnd(12);
    const ts  = (p.created_at || '').slice(0, 16).padEnd(17);
    const sum = (p.summary || '(untitled)').slice(0, 40);
    console.log(`  ${num}  ${id}  ${st}  ${key}  ${ts}  ${sum}`);
  }

  console.log(hr('═'));
  console.log('');
}

// ----------------------------------------------------------------
// Provider status display
// ----------------------------------------------------------------

async function showProviders(providers) {
  const c = await getChalk();
  console.log('');
  console.log(c.bold.cyan('  AI Providers'));
  console.log('');
  for (const p of providers) {
    const icon = p.available ? c.green('●') : c.red('○');
    const role = p.role === 'primary'  ? c.cyan(' primary ') :
                 p.role === 'fallback' ? c.yellow(' fallback') :
                 c.gray(' disabled');
    const extra = !p.available && p.reason ? c.gray(`  (${p.reason})`) : '';
    console.log(`  ${icon} ${p.name.padEnd(14)} ${role}${extra}`);
  }
  console.log('');
}

module.exports = {
  getChalk,
  hr,
  ask,
  showWelcome,
  promptUser,
  startAssistantResponse,
  endAssistantResponse,
  confirmSubmit,
  showHistory,
  showProviders,
};
