'use strict';

const { getDb } = require('../core/db');
const { converseWithFallback } = require('../core/providers');
const { fetchStory, createSubTasks, applyLabel } = require('./jira');
const { validatePlan } = require('./plan-builder');

const DECOMPOSE_SYSTEM = `You are an expert at breaking down software stories into small, executable sub-tasks.
Each sub-task should be completable by an autonomous AI coding agent in a single session (under 30 minutes).`;

function buildDecomposePrompt(story) {
  return `Break this Jira story into ordered, dependency-aware sub-tasks.

Story: ${story.key}
Summary: ${story.summary}
Priority: ${story.priority}
Description:
${story.description || '(no description)'}

Respond ONLY with valid JSON (no prose, no markdown fences):
{
  "steps": [
    {
      "order": 1,
      "type": "read|write|shell|test|git|research|config",
      "description": "what this sub-task does (be specific — this becomes the Jira sub-task title)",
      "target": "file path or command if applicable",
      "notes": "any context the executor needs",
      "depends_on": []
    }
  ]
}

Guidelines:
- Each step should be a single, focused unit of work
- Start with reads/research, then writes, then tests
- Use depends_on to express ordering (reference step order numbers)
- Be specific about file paths and commands where possible
- Keep step descriptions under 100 chars (they become Jira titles)
- Aim for 3-10 sub-tasks depending on story complexity`;
}

/**
 * Decompose a Jira story into sub-tasks.
 * @param {string} jiraKey - e.g. "GOJI-123"
 * @param {object} creds
 * @param {Function} [onStatus] - callback for progress updates
 * @returns {Promise<{subTasks: Array, story: object}>}
 */
async function decompose(jiraKey, creds, onStatus) {
  if (onStatus) onStatus(`Fetching story ${jiraKey} from Jira...`);

  const story = await fetchStory(jiraKey, creds);

  if (onStatus) onStatus(`Generating sub-tasks for: ${story.summary}`);

  const prompt = buildDecomposePrompt(story);

  let fullText = '';
  const result = await converseWithFallback(
    DECOMPOSE_SYSTEM,
    [{ role: 'user', content: prompt }],
    creds,
    (delta) => { fullText += delta; process.stdout.write(delta); },
  );

  console.log('');

  let parsed;
  try {
    let raw = result.text.trim();
    const fenceMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fenceMatch) raw = fenceMatch[1].trim();
    else {
      const start = raw.indexOf('{');
      const end   = raw.lastIndexOf('}');
      if (start !== -1 && end !== -1) raw = raw.slice(start, end + 1);
    }
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Failed to parse decomposition response as JSON: ${err.message}`);
  }

  const { plan, errors } = validatePlan({ summary: story.summary, ...parsed });
  if (errors.length) {
    console.warn(`\x1b[33m[decompose]\x1b[0m Validation warnings: ${errors.join('; ')}`);
  }

  if (onStatus) onStatus(`Creating ${plan.steps.length} sub-tasks in Jira...`);

  const subTasks = await createSubTasks(jiraKey, plan.steps, story.summary, creds);

  if (subTasks.length) {
    try {
      await applyLabel(jiraKey, 'planner_completed', creds);
    } catch (err) {
      console.warn(`\x1b[33m[jira]\x1b[0m Could not apply planner_completed: ${err.message.slice(0, 80)}`);
    }

    // Update plan row if it exists
    getDb().prepare(`
      UPDATE plans
      SET status = 'decomposed', updated_at = datetime('now')
      WHERE jira_key = ? AND status = 'submitted'
    `).run(jiraKey);
  }

  return { subTasks, story };
}

module.exports = { decompose };
