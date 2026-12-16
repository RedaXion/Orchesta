import { z } from 'zod';

export const TaskStatusSchema = z.enum([
  'PENDING',
  'ASSIGNED',
  'RUNNING',
  'WAITING_APPROVAL',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const TaskComplexitySchema = z.enum(['LOW', 'MEDIUM', 'HIGH']);
export type TaskComplexity = z.infer<typeof TaskComplexitySchema>;

export const ProjectStatusSchema = z.enum([
  'DRAFT',
  'ACTIVE',
  'PAUSED',
  'COMPLETED',
  'ARCHIVED',
  'CANCELLED',
]);
export type ProjectStatus = z.infer<typeof ProjectStatusSchema>;

export const DataSensitivitySchema = z.enum(['PUBLIC', 'INTERNAL', 'CONFIDENTIAL']);
export type DataSensitivity = z.infer<typeof DataSensitivitySchema>;

export const AgentStatusSchema = z.enum(['ACTIVE', 'PAUSED', 'DISABLED', 'CIRCUIT_OPEN']);
export type AgentStatus = z.infer<typeof AgentStatusSchema>;

export const ApprovalStatusSchema = z.enum(['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED']);
export type ApprovalStatus = z.infer<typeof ApprovalStatusSchema>;

export const RiskLevelSchema = z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

export const CreateProjectSchema = z.object({
  name: z.string().min(2).max(120),
  objective: z.string().min(5).max(4000),
  context_summary: z.string().max(4000).optional().default(''),
  priority: z.number().int().min(1).max(10).optional().default(5),
  owner_agent_id: z.string().optional().default('ceo'),
  budget_usd: z.number().min(0).max(1000).optional().default(0),
  data_sensitivity: DataSensitivitySchema.optional().default('PUBLIC'),
  repo_url: z.string().url().optional(),
  auto_kickoff: z.boolean().optional().default(true),
});

export const UpdateProjectSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  objective: z.string().min(5).max(4000).optional(),
  context_summary: z.string().max(4000).optional(),
  status: ProjectStatusSchema.optional(),
  priority: z.number().int().min(1).max(10).optional(),
  budget_usd: z.number().min(0).max(1000).optional(),
  data_sensitivity: DataSensitivitySchema.optional(),
});

export const CreateTaskSchema = z.object({
  project_id: z.string().min(1),
  parent_task_id: z.string().optional(),
  assigned_agent_id: z.string().min(1),
  title: z.string().min(2).max(160),
  description: z.string().min(5).max(8000),
  verifiable_goal: z.string().min(3).max(1000),
  priority: z.number().int().min(1).max(10).optional().default(5),
  complexity: TaskComplexitySchema.optional().default('MEDIUM'),
  max_steps: z.number().int().min(1).max(20).optional().default(10),
  max_retries: z.number().int().min(0).max(5).optional().default(3),
  max_budget_usd: z.number().min(0).max(100).optional().default(0),
  due_at: z.string().datetime().optional(),
  depends_on: z.array(z.string().min(1)).optional().default([]),
  enqueue_immediately: z.boolean().optional().default(true),
});

export const CreateScheduleSchema = z.object({
  name: z.string().min(2).max(120),
  cron_expression: z.string().min(5).max(60),
  project_id: z.string().min(1),
  target_agent_id: z.string().min(1),
  task_template: z.object({
    title: z.string().min(2).max(160),
    description: z.string().min(5).max(4000),
    verifiable_goal: z.string().min(3).max(1000),
    priority: z.number().int().min(1).max(10).optional().default(5),
    complexity: TaskComplexitySchema.optional().default('LOW'),
  }),
  enabled: z.boolean().optional().default(true),
});

export const DecideApprovalSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  decided_by: z.enum(['OWNER_DASHBOARD', 'OWNER_TELEGRAM']).optional().default('OWNER_DASHBOARD'),
  decision_note: z.string().max(1000).optional(),
});

export interface TaskQueueMessage {
  type: 'EXECUTE_TASK';
  taskId: string;
  projectId: string;
  agentId: string;
  enqueuedAt: string;
}
