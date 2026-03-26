'use strict';

const REQUIRED_FIELDS = ['summary', 'steps'];

const FIELD_DEFAULTS = {
  description:         '',
  priority:            'Medium',
  story_points:        3,
  estimated_minutes:   30,
  steps:               [],
  risks:               [],
  acceptance_criteria: [],
  definition_of_done:  'All steps completed successfully.',
};

/**
 * Validate and normalise a plan object extracted from AI.
 * Returns { valid, plan, errors }.
 */
function validatePlan(raw) {
  const errors = [];

  if (!raw || typeof raw !== 'object') {
    return { valid: false, plan: null, errors: ['Plan is not a valid JSON object.'] };
  }

  for (const field of REQUIRED_FIELDS) {
    if (!raw[field]) errors.push(`Missing required field: ${field}`);
  }

  if (raw.steps && !Array.isArray(raw.steps)) {
    errors.push('steps must be an array.');
  } else if (raw.steps?.length === 0) {
    errors.push('Plan has no steps.');
  }

  if (raw.steps?.length) {
    for (let i = 0; i < raw.steps.length; i++) {
      const s = raw.steps[i];
      if (!s.description) errors.push(`Step ${i + 1} missing description.`);
      if (!s.order) raw.steps[i].order = i + 1;
      if (!s.type)  raw.steps[i].type = 'shell';
      if (!s.depends_on) raw.steps[i].depends_on = [];
    }
  }

  // Fill defaults
  const plan = { ...FIELD_DEFAULTS, ...raw };

  // Normalise priority
  const validPriorities = ['Highest', 'High', 'Medium', 'Low', 'Lowest'];
  if (!validPriorities.includes(plan.priority)) {
    plan.priority = 'Medium';
  }

  // Clamp story points
  if (typeof plan.story_points !== 'number' || plan.story_points < 1) {
    plan.story_points = 3;
  }

  return {
    valid:  errors.length === 0,
    plan,
    errors,
  };
}

/**
 * Render a plan as a formatted string for terminal preview.
 */
function renderPlan(plan, chalk) {
  const c     = chalk;
  const lines = [];

  const hr = (ch = '─', len = 60) => ch.repeat(len);

  lines.push('');
  lines.push(hr('═'));
  lines.push(c.bold.cyan('  Plan Preview'));
  lines.push(hr('═'));
  lines.push(c.bold(`  ${plan.summary}`));
  lines.push(c.gray(`  Priority: ${plan.priority}  |  SP: ${plan.story_points}  |  Est: ~${plan.estimated_minutes || '?'} min`));

  if (plan.description) {
    lines.push('');
    const descLines = plan.description.split('\n');
    for (const dl of descLines) lines.push(c.white(`  ${dl}`));
  }

  if (plan.steps?.length) {
    lines.push('');
    lines.push(c.bold('  Steps:'));
    for (const step of plan.steps) {
      const type = c.cyan(`[${step.type}]`);
      const deps = step.depends_on?.length ? c.gray(` (after ${step.depends_on.join(',')})`) : '';
      lines.push(`    ${String(step.order).padStart(2)}. ${type} ${step.description}${deps}`);
      if (step.target) lines.push(c.gray(`        → ${step.target}`));
      if (step.notes)  lines.push(c.gray(`        ℹ ${step.notes}`));
    }
  }

  if (plan.risks?.length) {
    lines.push('');
    lines.push(c.yellow('  Risks:'));
    for (const r of plan.risks) lines.push(c.yellow(`    · ${r}`));
  }

  if (plan.acceptance_criteria?.length) {
    lines.push('');
    lines.push(c.bold('  Acceptance Criteria:'));
    for (const ac of plan.acceptance_criteria) lines.push(c.green(`    ✓ ${ac}`));
  }

  if (plan.definition_of_done) {
    lines.push('');
    lines.push(c.bold('  Done when:'));
    lines.push(c.green(`    ${plan.definition_of_done}`));
  }

  lines.push(hr('═'));
  return lines.join('\n');
}

module.exports = { validatePlan, renderPlan };
