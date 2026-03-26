'use strict';

const os = require('os');
const { getDb, getConfig } = require('../core/db');

const HOST_TAG = `_${os.userInfo().username}@${os.hostname()}_`;

async function sendSlack(message, creds) {
  if (getConfig('slack_notify') !== 'true') return;

  const token = creds?.get?.('SLACK_BOT_TOKEN');
  if (!token) return;

  try {
    const { default: fetch } = await import('node-fetch');
    const isWebhook = token.startsWith('https://hooks.slack.com/');

    if (isWebhook) {
      const res = await fetch(token, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: message }),
      });
      if (!res.ok) throw new Error(`Webhook returned ${res.status}`);
    } else {
      const channel = getConfig('slack_channel', '#planner');
      const res = await fetch('https://slack.com/api/chat.postMessage', {
        method:  'POST',
        headers: {
          'Content-Type':  'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ channel, text: message, unfurl_links: false }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error);
    }

    logNotification('slack', 'plan_event', message, 'sent');
  } catch (err) {
    console.error(`\x1b[31m[notify]\x1b[0m Slack failed: ${err.message}`);
    logNotification('slack', 'plan_event', message, 'failed');
  }
}

async function notifyPlanSubmitted(jiraKey, summary, creds) {
  const jiraUrl   = creds?.get?.('JIRA_URL') || '';
  const ticketUrl = `${jiraUrl}/browse/${jiraKey}`;

  const message = [
    `:memo: *New plan submitted* · ${HOST_TAG}`,
    `*Ticket:* <${ticketUrl}|${jiraKey}>`,
    `*Summary:* ${summary}`,
    `_Ready for decomposition and execution._`,
  ].join('\n');

  await sendSlack(message, creds);
}

async function notifyPlanDecomposed(jiraKey, subTaskCount, creds) {
  const jiraUrl   = creds?.get?.('JIRA_URL') || '';
  const ticketUrl = `${jiraUrl}/browse/${jiraKey}`;

  const message = [
    `:jigsaw: *Plan decomposed into ${subTaskCount} sub-tasks* · ${HOST_TAG}`,
    `*Story:* <${ticketUrl}|${jiraKey}>`,
    `_Sub-tasks labelled \`ai_pending\` — ready for worker execution._`,
  ].join('\n');

  await sendSlack(message, creds);
}

function logNotification(channel, event, payload, status = 'sent') {
  try {
    getDb().prepare(`
      INSERT INTO notifications (event, channel, payload, status)
      VALUES (?, ?, ?, ?)
    `).run(event, channel, typeof payload === 'string' ? payload : JSON.stringify(payload), status);
  } catch { /* non-fatal */ }
}

module.exports = {
  sendSlack,
  notifyPlanSubmitted,
  notifyPlanDecomposed,
  logNotification,
};
