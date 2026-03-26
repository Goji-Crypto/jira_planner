'use strict';

const { getDb } = require('../core/db');
const { converseWithFallback } = require('../core/providers');

const SYSTEM_PROMPT = `You are an expert technical planning assistant helping an engineer plan a software development task.

Your role:
- Understand what the engineer wants to accomplish
- Ask focused clarifying questions (1–2 at a time, not long lists)
- Identify risks, dependencies, and unknowns
- Suggest concrete approaches and trade-offs
- Help estimate effort realistically

Conversation style:
- Be concise and direct
- Don't repeat what the user already said
- When you have enough information, suggest the user type /plan to extract the structured plan
- If the task is unclear, ask questions before suggesting an approach

You are NOT executing the work — you are helping plan it so that another AI agent (or human) can execute it later. Focus on producing a clear, actionable plan.`;

const EXTRACT_PROMPT = `Based on our entire conversation, produce a structured execution plan as JSON.

Respond ONLY with valid JSON in this exact shape (no prose, no markdown fences):
{
  "summary": "one-line summary of the work (suitable as a Jira story title)",
  "description": "2-3 paragraph description suitable for a Jira story body",
  "priority": "High|Medium|Low",
  "story_points": <number 1-13>,
  "estimated_minutes": <number>,
  "steps": [
    {
      "order": 1,
      "type": "read|write|shell|test|git|research|config",
      "description": "what this step does",
      "target": "file path or command if applicable",
      "notes": "any caveats or context",
      "depends_on": []
    }
  ],
  "risks": ["list any risks or unknowns"],
  "acceptance_criteria": ["testable acceptance criteria"],
  "definition_of_done": "how to verify this is complete"
}

Be specific and conservative. Include all steps discussed. Flag anything uncertain in risks.
Number the steps in execution order. Use depends_on to express ordering constraints.`;

class PlanConversation {
  constructor(creds, planId = null) {
    this.creds      = creds;
    this.messages    = [];
    this.totalInput  = 0;
    this.totalOutput = 0;
    this.planId      = planId;

    if (!planId) {
      const row = getDb().prepare(`
        INSERT INTO plans (status, conversation, created_at, updated_at)
        VALUES ('drafting', '[]', datetime('now'), datetime('now'))
        RETURNING id
      `).get();
      this.planId = row.id;
    }
  }

  async send(userMessage, onDelta) {
    this.messages.push({ role: 'user', content: userMessage });

    const result = await converseWithFallback(
      SYSTEM_PROMPT, this.messages, this.creds, onDelta
    );

    this.messages.push({ role: 'assistant', content: result.text });
    this.totalInput  += result.inputTokens;
    this.totalOutput += result.outputTokens;

    this._save();

    return result;
  }

  async extractPlan(onDelta) {
    this.messages.push({ role: 'user', content: EXTRACT_PROMPT });

    const result = await converseWithFallback(
      SYSTEM_PROMPT, this.messages, this.creds, onDelta
    );

    this.messages.push({ role: 'assistant', content: result.text });
    this.totalInput  += result.inputTokens;
    this.totalOutput += result.outputTokens;

    this._save();

    return this._parseJSON(result.text);
  }

  _parseJSON(text) {
    let raw = text.trim();
    const fenceMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fenceMatch) raw = fenceMatch[1].trim();

    if (!fenceMatch) {
      const start = raw.indexOf('{');
      const end   = raw.lastIndexOf('}');
      if (start !== -1 && end !== -1) raw = raw.slice(start, end + 1);
    }

    return JSON.parse(raw);
  }

  _save() {
    getDb().prepare(`
      UPDATE plans
      SET conversation  = ?,
          token_input   = ?,
          token_output  = ?,
          updated_at    = datetime('now')
      WHERE id = ?
    `).run(
      JSON.stringify(this.messages),
      this.totalInput,
      this.totalOutput,
      this.planId,
    );
  }

  static resume(planId, creds) {
    const row = getDb().prepare('SELECT * FROM plans WHERE id = ?').get(planId);
    if (!row) throw new Error(`Plan #${planId} not found.`);
    if (row.status !== 'drafting') {
      throw new Error(`Plan #${planId} is ${row.status}, not drafting.`);
    }

    const conv = new PlanConversation(creds, planId);
    try {
      conv.messages = JSON.parse(row.conversation || '[]');
    } catch {
      conv.messages = [];
    }
    conv.totalInput  = row.token_input  || 0;
    conv.totalOutput = row.token_output || 0;
    return conv;
  }

  static listDrafts() {
    return getDb().prepare(`
      SELECT id, summary, created_at, updated_at
      FROM plans
      WHERE status = 'drafting'
      ORDER BY updated_at DESC
      LIMIT 20
    `).all();
  }
}

module.exports = { PlanConversation, SYSTEM_PROMPT, EXTRACT_PROMPT };
