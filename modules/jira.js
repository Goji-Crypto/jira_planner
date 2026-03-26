'use strict';

const { getConfig } = require('../core/db');

// ----------------------------------------------------------------
// Jira REST API v3 helpers
// ----------------------------------------------------------------

function jiraAuth(creds) {
  const baseUrl = creds.get('JIRA_URL').replace(/\/+$/, '');
  const email   = creds.get('JIRA_EMAIL');
  const token   = creds.get('JIRA_API_TOKEN');
  const auth    = Buffer.from(`${email}:${token}`).toString('base64');
  return { baseUrl, auth };
}

async function jiraFetch(method, path, creds, body = null) {
  const { default: fetch } = await import('node-fetch');
  const { baseUrl, auth }  = jiraAuth(creds);

  const opts = {
    method,
    headers: {
      'Authorization': `Basic ${auth}`,
      'Accept':        'application/json',
      'Content-Type':  'application/json',
    },
  };
  if (body) opts.body = JSON.stringify(body);

  const res = await fetch(`${baseUrl}${path}`, opts);

  if (!res.ok) {
    const text = await res.text();
    throw new Error(text);
  }

  if (res.status === 204) return null;

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }
  return null;
}

// ----------------------------------------------------------------
// Project key resolution
// ----------------------------------------------------------------

let _resolvedProjectKey = null;

async function getProjectKey(creds) {
  if (_resolvedProjectKey) return _resolvedProjectKey;

  const configured = getConfig('jira_project_key');
  if (!configured) throw new Error('jira_project_key is not configured.');

  if (!/\s/.test(configured)) {
    _resolvedProjectKey = configured;
    return configured;
  }

  const projects = await jiraFetch('GET', '/rest/api/3/project', creds);
  const match = projects.find(p =>
    p.name.toLowerCase() === configured.toLowerCase() || p.key === configured
  );
  if (match) {
    _resolvedProjectKey = match.key;
    return match.key;
  }
  throw new Error(`Could not resolve project: "${configured}"`);
}

// ----------------------------------------------------------------
// ADF helpers
// ----------------------------------------------------------------

function extractAdfText(node) {
  if (!node) return '';
  if (node.type === 'text') return node.text || '';
  if (!node.content) return '';
  return node.content.map(extractAdfText).join(
    node.type === 'paragraph' || node.type === 'heading' ? '\n' : ''
  );
}

function textToAdf(text) {
  return {
    type: 'doc',
    version: 1,
    content: text.split('\n').filter(Boolean).map(line => ({
      type: 'paragraph',
      content: [{ type: 'text', text: line }],
    })),
  };
}

// ----------------------------------------------------------------
// Standard (non-subtask) issue type resolution
// ----------------------------------------------------------------

let _storyIssueType = null;

const PREFERRED_TYPE_NAMES = ['story', 'user story', 'task'];
const _log = (msg) => console.error(`\x1b[90m[jira]\x1b[0m ${msg}`);

async function getStoryIssueType(creds) {
  if (_storyIssueType) return _storyIssueType;

  const override = getConfig('jira_issue_type');
  if (override) {
    _log(`Using configured issue type: "${override}"`);
    _storyIssueType = { name: override };
    return _storyIssueType;
  }

  const projectKey = await getProjectKey(creds);
  let types = [];

  // 1) Old-style createmeta — works on most Jira Cloud instances
  if (!types.length) {
    try {
      const meta = await jiraFetch('GET',
        `/rest/api/3/issue/createmeta?projectKeys=${projectKey}&expand=projects.issuetypes`, creds);
      const projects = meta.projects || [];
      const proj = projects.find(p => p.key.toUpperCase() === projectKey.toUpperCase());
      types = proj?.issuetypes || [];
      _log(`createmeta (classic) → ${types.length} type(s)` + (!proj && projects.length ? ` (keys: ${projects.map(p => p.key)})` : ''));
    } catch (e) { _log(`createmeta (classic) failed: ${e.message.slice(0, 100)}`); }
  }

  // 2) New-style createmeta (Jira Cloud 2024+)
  if (!types.length) {
    try {
      const meta = await jiraFetch('GET',
        `/rest/api/3/issue/createmeta/${projectKey}/issuetypes`, creds);
      types = meta.issueTypes || meta.values || [];
      _log(`createmeta (new) → ${types.length} type(s)`);
    } catch (e) { _log(`createmeta (new) failed: ${e.message.slice(0, 100)}`); }
  }

  // 3) Project endpoint
  if (!types.length) {
    try {
      const proj = await jiraFetch('GET', `/rest/api/3/project/${projectKey}`, creds);
      types = proj.issueTypes || [];
      _log(`project endpoint → ${types.length} type(s)`);
    } catch (e) { _log(`project endpoint failed: ${e.message.slice(0, 100)}`); }
  }

  // 4) Global list
  if (!types.length) {
    try {
      types = await jiraFetch('GET', '/rest/api/3/issuetype', creds);
      _log(`global issuetype → ${types.length} type(s)`);
    } catch (e) { _log(`global issuetype failed: ${e.message.slice(0, 100)}`); }
  }

  _log(`All types: ${types.map(t => `${t.name}(id=${t.id}, subtask=${t.subtask})`).join(', ') || '(none)'}`);

  const standard = types.filter(t => !t.subtask);

  for (const preferred of PREFERRED_TYPE_NAMES) {
    const match = standard.find(t => t.name.toLowerCase() === preferred);
    if (match) { _storyIssueType = { id: match.id }; return _storyIssueType; }
  }

  if (standard.length) {
    _storyIssueType = { id: standard[0].id };
    return _storyIssueType;
  }

  throw new Error(`No standard issue type found for project ${projectKey}. `
    + `Set one manually: node planner.js --set jira-issue-type Task`);
}

// ----------------------------------------------------------------
// Create a story in Jira
// ----------------------------------------------------------------

async function createStory(plan, creds) {
  const project   = await getProjectKey(creds);
  const issueType = await getStoryIssueType(creds);

  const descParts = [];

  if (plan.description) {
    descParts.push(plan.description);
  }

  if (plan.steps?.length) {
    descParts.push('');
    descParts.push('Execution Steps:');
    for (const s of plan.steps) {
      descParts.push(`${s.order}. [${s.type}] ${s.description}${s.target ? ' → ' + s.target : ''}`);
      if (s.notes) descParts.push(`   Note: ${s.notes}`);
    }
  }

  if (plan.risks?.length) {
    descParts.push('');
    descParts.push('Risks:');
    for (const r of plan.risks) descParts.push(`- ${r}`);
  }

  if (plan.acceptance_criteria?.length) {
    descParts.push('');
    descParts.push('Acceptance Criteria:');
    for (const ac of plan.acceptance_criteria) descParts.push(`- ${ac}`);
  }

  if (plan.definition_of_done) {
    descParts.push('');
    descParts.push(`Definition of Done: ${plan.definition_of_done}`);
  }

  if (plan.estimated_minutes) {
    descParts.push('');
    descParts.push(`Estimated: ~${plan.estimated_minutes} min`);
  }

  const fields = {
    project:     { key: project },
    summary:     (plan.summary || 'Untitled plan').slice(0, 255),
    description: textToAdf(descParts.join('\n')),
    issuetype:   issueType,
    labels:      ['ai_planned'],
  };

  if (plan.story_points) {
    fields.customfield_10016 = plan.story_points;
  }

  try {
    return await jiraFetch('POST', '/rest/api/3/issue', creds, { fields });
  } catch (err) {
    const errFields = JSON.parse(err.message)?.errors;
    if (errFields && Object.keys(errFields).some(k => k.startsWith('customfield'))) {
      for (const k of Object.keys(errFields)) {
        if (k.startsWith('customfield')) {
          _log(`Dropping unsupported field: ${k}`);
          delete fields[k];
        }
      }
      return await jiraFetch('POST', '/rest/api/3/issue', creds, { fields });
    }
    throw err;
  }
}

// ----------------------------------------------------------------
// Apply a label
// ----------------------------------------------------------------

async function applyLabel(jiraKey, label, creds) {
  const issue  = await jiraFetch('GET', `/rest/api/3/issue/${jiraKey}?fields=labels`, creds);
  const labels = (issue.fields.labels || []).map(l => typeof l === 'string' ? l : l.name || l);

  if (!labels.includes(label)) {
    await jiraFetch('PUT', `/rest/api/3/issue/${jiraKey}`, creds, {
      fields: { labels: [...labels, label] },
    });
  }
}

// ----------------------------------------------------------------
// Create issue link
// ----------------------------------------------------------------

async function createIssueLink(inwardKey, outwardKey, creds) {
  await jiraFetch('POST', '/rest/api/3/issueLink', creds, {
    type:         { name: 'Blocks' },
    inwardIssue:  { key: inwardKey },
    outwardIssue: { key: outwardKey },
  });
}

// ----------------------------------------------------------------
// Sub-task management
// ----------------------------------------------------------------

let _subTaskTypeId = null;

async function getSubTaskIssueTypeId(creds) {
  if (_subTaskTypeId) return _subTaskTypeId;
  const projectKey = await getProjectKey(creds);

  try {
    const meta = await jiraFetch('GET', `/rest/api/3/issue/createmeta/${projectKey}/issuetypes`, creds);
    const types = meta.issueTypes || meta.values || [];
    const subType = types.find(t => t.subtask === true);
    if (subType) {
      _subTaskTypeId = subType.id;
      return _subTaskTypeId;
    }
  } catch { /* fall through */ }

  const allTypes = await jiraFetch('GET', '/rest/api/3/issuetype', creds);
  const subType = allTypes.find(t =>
    t.subtask === true && (!t.scope || t.scope === 'global' || !t.scope.project)
  );
  if (!subType) throw new Error('No sub-task issue type found for project ' + projectKey);
  _subTaskTypeId = subType.id;
  return _subTaskTypeId;
}

async function createSubTasks(parentKey, steps, planSummary, creds) {
  const project   = await getProjectKey(creds);
  const subTypeId = await getSubTaskIssueTypeId(creds);
  const results   = [];

  for (const step of steps) {
    const summary   = `[Step ${step.order}] ${step.description}`.slice(0, 255);
    const descLines = [
      `Type: ${step.type}`,
      step.target ? `Target: ${step.target}` : null,
      step.notes  ? `Notes: ${step.notes}`   : null,
      '',
      `Parent plan: ${planSummary}`,
    ].filter(l => l !== null);

    try {
      const created = await jiraFetch('POST', '/rest/api/3/issue', creds, {
        fields: {
          project:     { key: project },
          parent:      { key: parentKey },
          summary,
          description: textToAdf(descLines.join('\n')),
          issuetype:   { id: subTypeId },
          labels:      ['ai_pending'],
        },
      });
      results.push({ key: created.key, step });
    } catch (err) {
      console.error(`\x1b[31m[jira]\x1b[0m Failed step ${step.order}: ${err.message.slice(0, 150)}`);
    }
  }

  // Wire up dependency links
  const orderToKey = {};
  for (const { key, step } of results) orderToKey[step.order] = key;

  for (const { key, step } of results) {
    for (const depOrder of (step.depends_on || [])) {
      const blockerKey = orderToKey[depOrder];
      if (blockerKey) {
        try {
          await createIssueLink(blockerKey, key, creds);
        } catch (err) {
          console.warn(`\x1b[33m[jira]\x1b[0m Could not link ${blockerKey}→${key}: ${err.message.slice(0, 80)}`);
        }
      }
    }
  }

  // Apply next_stage gate on parent
  try {
    await applyLabel(parentKey, 'next_stage', creds);
  } catch (err) {
    console.warn(`\x1b[33m[jira]\x1b[0m Could not apply next_stage: ${err.message.slice(0, 80)}`);
  }

  return results;
}

// ----------------------------------------------------------------
// Read a story from Jira (for decompose)
// ----------------------------------------------------------------

async function fetchStory(jiraKey, creds) {
  const issue = await jiraFetch('GET', `/rest/api/3/issue/${jiraKey}?fields=summary,description,priority,labels,issuetype,customfield_10016`, creds);

  let descText = '';
  const desc = issue.fields.description;
  if (typeof desc === 'string') descText = desc;
  else if (desc?.content) descText = extractAdfText(desc);

  return {
    key:          issue.key,
    summary:      issue.fields.summary,
    description:  descText,
    priority:     issue.fields.priority?.name || 'Medium',
    labels:       issue.fields.labels || [],
    storyPoints:  issue.fields.customfield_10016 || null,
  };
}

module.exports = {
  jiraFetch,
  getProjectKey,
  extractAdfText,
  textToAdf,
  createStory,
  applyLabel,
  createSubTasks,
  createIssueLink,
  fetchStory,
};
