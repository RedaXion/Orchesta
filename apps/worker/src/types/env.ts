import type { TaskQueueMessage } from '@orchesta/shared';

export interface WorkflowInstanceHandle {
  id: string;
  status(): Promise<{ status: string; output?: unknown; error?: string }>;
  sendEvent(event: { type: string; payload?: unknown }): Promise<void>;
}

export interface AgentWorkflowBinding {
  create(options: { id?: string; params: { taskId: string } }): Promise<WorkflowInstanceHandle>;
  get(id: string): Promise<WorkflowInstanceHandle>;
}

export interface Env {
  // Bindings
  DB: D1Database;
  ARTIFACTS?: R2Bucket;
  TASK_QUEUE: Queue<TaskQueueMessage>;
  AGENT_WORKFLOW: AgentWorkflowBinding;
  AI: Ai;

  // Vars
  ENVIRONMENT: string;
  BUDGET_MODE: string;

  // Secrets (configured via `wrangler secret put`, NEVER hardcoded)
  ADMIN_API_KEY?: string;
  CF_ACCESS_AUD?: string;
  GEMINI_API_KEY?: string;
  GROQ_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  OWNER_TELEGRAM_CHAT_ID?: string;
  GITHUB_WEBHOOK_SECRET?: string;
}
