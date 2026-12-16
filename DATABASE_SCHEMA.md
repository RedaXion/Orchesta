# DATABASE_SCHEMA.md — Esquema de Base de Datos (Cloudflare D1 / SQLite)

> **Motor:** Cloudflare D1 (SQLite 3 + FTS5)  
> **Principio de Diseño para D1:** D1 contabiliza **filas escaneadas (*rows read*)**. Por ello, toda consulta frecuente cuenta con índices compuestos explícitos para evitar *full table scans* y mantenerse ampliamente dentro del límite gratuito (5M reads/día, 100k writes/día, 500 MB/DB). Los documentos extensos y logs pesados se almacenan en **Cloudflare R2** y aquí solo se guardan metadatos, resúmenes y punteros `r2_key`.

---

## 1. Diagrama Entidad-Relación (ER)

```mermaid
erDiagram
    AGENTS ||--o{ TASKS : "assigned_to"
    PROJECTS ||--o{ TASKS : "contains"
    TASKS ||--o{ TASK_DEPENDENCIES : "depends_on"
    TASKS ||--o{ TASK_STEPS : "checkpoints"
    TASKS ||--o{ APPROVALS : "requires"
    TASKS ||--o{ LLM_USAGE_LOGS : "consumes"
    PROJECTS ||--o{ ARTIFACTS : "produces"
    PROJECTS ||--o{ KNOWLEDGE_ITEMS : "documents"
    AGENTS ||--o{ AUDIT_LOGS : "performs"

    AGENTS {
        text id PK
        text role
        text department
        text status
        real daily_budget_usd
    }
    PROJECTS {
        text id PK
        text name
        text status
        real budget_usd
        real spent_usd
    }
    TASKS {
        text id PK
        text project_id FK
        text parent_task_id FK
        text agent_id FK
        text status
        int priority
        int delegation_depth
        real max_budget_usd
        real spent_usd
    }
    APPROVALS {
        text id PK
        text task_id FK
        text action_type
        text status
        text risk_level
    }
    LLM_USAGE_LOGS {
        text id PK
        text task_id FK
        text agent_id FK
        text provider
        text model
        int input_tokens
        int output_tokens
        real cost_usd
    }
```

---

## 2. DDL Completo (SQLite / Cloudflare D1)

```sql
PRAGMA foreign_keys = ON;

-- ============================================================================
-- 1. ORGANIZACIÓN Y AGENTES
-- ============================================================================
CREATE TABLE agents (
    id TEXT PRIMARY KEY,                     -- ej: 'ceo', 'research', 'software_factory', 'qa'
    name TEXT NOT NULL,
    department TEXT NOT NULL,                -- 'EXECUTIVE' | 'RESEARCH' | 'SOFTWARE' | 'BIZDEV' | 'MARKETING' | 'FINANCE' | 'QA'
    description TEXT NOT NULL,
    system_prompt TEXT NOT NULL,
    allowed_tools_json TEXT NOT NULL DEFAULT '[]',       -- Lista estricta de herramientas permitidas
    model_policy_json TEXT NOT NULL DEFAULT '{}',        -- Preferencias de tier/modelo/privacidad
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PAUSED', 'DISABLED', 'CIRCUIT_OPEN')),
    daily_budget_usd REAL NOT NULL DEFAULT 0.25,
    monthly_budget_usd REAL NOT NULL DEFAULT 2.00,
    max_concurrent_tasks INTEGER NOT NULL DEFAULT 2,
    consecutive_errors INTEGER NOT NULL DEFAULT 0,
    circuit_open_until TEXT,                 -- ISO-8601 UTC
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ============================================================================
-- 2. PROYECTOS
-- ============================================================================
CREATE TABLE projects (
    id TEXT PRIMARY KEY,                     -- ULID / UUIDv7
    name TEXT NOT NULL,
    objective TEXT NOT NULL,
    context_summary TEXT NOT NULL DEFAULT '',-- Resumen compacto (< 800 tokens) inyectado a agentes
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED', 'ARCHIVED', 'CANCELLED')),
    priority INTEGER NOT NULL DEFAULT 5 CHECK (priority BETWEEN 1 AND 10),
    owner_agent_id TEXT REFERENCES agents(id),
    budget_usd REAL NOT NULL DEFAULT 1.50,
    spent_usd REAL NOT NULL DEFAULT 0.0,
    data_sensitivity TEXT NOT NULL DEFAULT 'PUBLIC' CHECK (data_sensitivity IN ('PUBLIC', 'INTERNAL', 'CONFIDENTIAL')),
    repo_url TEXT,                           -- Repositorio GitHub autorizado (si aplica)
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    completed_at TEXT
);

CREATE INDEX idx_projects_status_priority ON projects(status, priority DESC);

-- ============================================================================
-- 3. TAREAS Y DAG DE DEPENDENCIAS
-- ============================================================================
CREATE TABLE tasks (
    id TEXT PRIMARY KEY,                     -- ULID / UUIDv7
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    parent_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
    assigned_agent_id TEXT NOT NULL REFERENCES agents(id),
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    verifiable_goal TEXT NOT NULL,           -- Criterio verificable de éxito
    priority INTEGER NOT NULL DEFAULT 5 CHECK (priority BETWEEN 1 AND 10),
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
        status IN ('PENDING', 'ASSIGNED', 'RUNNING', 'WAITING_APPROVAL', 'COMPLETED', 'FAILED', 'CANCELLED')
    ),
    complexity TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (complexity IN ('LOW', 'MEDIUM', 'HIGH')),
    delegation_depth INTEGER NOT NULL DEFAULT 0 CHECK (delegation_depth BETWEEN 0 AND 3),
    max_steps INTEGER NOT NULL DEFAULT 10,
    current_step INTEGER NOT NULL DEFAULT 0,
    retry_count INTEGER NOT NULL DEFAULT 0,
    max_retries INTEGER NOT NULL DEFAULT 3,
    qa_revision_count INTEGER NOT NULL DEFAULT 0 CHECK (qa_revision_count <= 2),
    max_budget_usd REAL NOT NULL DEFAULT 0.15,
    spent_usd REAL NOT NULL DEFAULT 0.0,
    workflow_instance_id TEXT,               -- ID de instancia de Cloudflare Workflow
    result_summary TEXT,
    result_r2_key TEXT,                      -- Resultado completo en R2 si excede 4 KB
    last_error TEXT,
    due_at TEXT,
    started_at TEXT,
    heartbeat_at TEXT,                       -- Detecta tareas colgadas
    completed_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_tasks_status_priority ON tasks(status, priority DESC, created_at ASC);
CREATE INDEX idx_tasks_project_status ON tasks(project_id, status);
CREATE INDEX idx_tasks_agent_status ON tasks(assigned_agent_id, status);
CREATE INDEX idx_tasks_running_heartbeat ON tasks(status, heartbeat_at) WHERE status = 'RUNNING';

CREATE TABLE task_dependencies (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    depends_on_task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (task_id, depends_on_task_id),
    CHECK (task_id <> depends_on_task_id)
);

CREATE INDEX idx_task_deps_depends_on ON task_dependencies(depends_on_task_id);

-- Checkpoints y memoria de trabajo por paso
CREATE TABLE task_steps (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    step_number INTEGER NOT NULL,
    step_type TEXT NOT NULL CHECK (step_type IN ('THINK', 'TOOL_CALL', 'TOOL_RESULT', 'DELEGATE', 'SANDBOX_DISPATCH', 'CHECKPOINT', 'ERROR')),
    tool_name TEXT,
    action_hash TEXT,                        -- SHA-256(tool_name + args) para doom-loop detector
    summary TEXT NOT NULL,
    payload_r2_key TEXT,                     -- Payload completo en R2 si es grande
    status TEXT NOT NULL DEFAULT 'OK' CHECK (status IN ('OK', 'ERROR', 'WAITING')),
    duration_ms INTEGER,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (task_id, step_number)
);

CREATE INDEX idx_task_steps_task_order ON task_steps(task_id, step_number DESC);

-- ============================================================================
-- 4. APROBACIONES HUMANAS (HUMAN-IN-THE-LOOP)
-- ============================================================================
CREATE TABLE approvals (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    requesting_agent_id TEXT NOT NULL REFERENCES agents(id),
    action_type TEXT NOT NULL,               -- 'EXTERNAL_COMM' | 'PAYMENT' | 'DEPLOY_PROD' | 'MERGE_MAIN' | 'BUDGET_OVERRIDE' | 'EXTERNAL_SERVICE'
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    risk_level TEXT NOT NULL CHECK (risk_level IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    payload_json TEXT NOT NULL,              -- Detalles exactos de la acción a autorizar
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED')),
    decided_by TEXT,                         -- 'OWNER_DASHBOARD' | 'OWNER_TELEGRAM'
    decision_note TEXT,
    telegram_message_id TEXT,
    expires_at TEXT,
    decided_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_approvals_status_created ON approvals(status, created_at DESC);

-- ============================================================================
-- 5. MODEL ROUTER, CONSUMO DE TOKENS Y CONTROL FINANCIERO
-- ============================================================================
CREATE TABLE llm_providers (
    id TEXT PRIMARY KEY,                     -- 'groq' | 'gemini' | 'openrouter' | 'openai' | 'anthropic' | 'workers_ai'
    name TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    is_free_tier INTEGER NOT NULL DEFAULT 0,
    privacy_safe INTEGER NOT NULL DEFAULT 0, -- 1 = apto para CONFIDENTIAL; 0 = solo PUBLIC
    circuit_status TEXT NOT NULL DEFAULT 'CLOSED' CHECK (circuit_status IN ('CLOSED', 'OPEN')),
    circuit_open_until TEXT,
    config_json TEXT NOT NULL DEFAULT '{}',  -- Modelos habilitados, precios por 1M tokens, RPM/RPD
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE llm_usage_logs (
    id TEXT PRIMARY KEY,
    task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    agent_id TEXT NOT NULL REFERENCES agents(id),
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    tier TEXT NOT NULL CHECK (tier IN ('TIER_0_FREE', 'TIER_1_ECON', 'TIER_2_PRO')),
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cached_tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0.0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK (status IN ('SUCCESS', 'RATE_LIMITED', 'ERROR', 'BLOCKED_BUDGET')),
    error_message TEXT,
    usage_date TEXT NOT NULL,                -- 'YYYY-MM-DD' UTC para agregación rápida
    usage_month TEXT NOT NULL,               -- 'YYYY-MM' UTC
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_usage_date_agent ON llm_usage_logs(usage_date, agent_id);
CREATE INDEX idx_usage_month_provider ON llm_usage_logs(usage_month, provider);
CREATE INDEX idx_usage_project ON llm_usage_logs(project_id, created_at DESC);

-- ============================================================================
-- 6. MEMORIA, CONOCIMIENTO Y ARTEFACTOS
-- ============================================================================
CREATE TABLE artifacts (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
    created_by_agent_id TEXT NOT NULL REFERENCES agents(id),
    title TEXT NOT NULL,
    artifact_type TEXT NOT NULL,             -- 'REPORT' | 'SPEC' | 'PROPOSAL' | 'CODE_DIFF' | 'PR_SUMMARY' | 'FINANCIAL_REPORT'
    mime_type TEXT NOT NULL DEFAULT 'text/markdown',
    r2_key TEXT NOT NULL UNIQUE,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    summary TEXT NOT NULL,                   -- Resumen breve para índice sin leer R2
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_artifacts_project ON artifacts(project_id, created_at DESC);

CREATE TABLE knowledge_items (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL CHECK (scope IN ('PROJECT', 'ORGANIZATIONAL', 'POSTMORTEM', 'SOP')),
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    content TEXT NOT NULL,                   -- Texto estructurado y conciso
    tags TEXT NOT NULL DEFAULT '',           -- CSV de etiquetas
    source_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_knowledge_scope_project ON knowledge_items(scope, project_id);

-- Búsqueda Full-Text nativa en SQLite D1 (costo $0)
CREATE VIRTUAL TABLE knowledge_fts USING fts5(
    title,
    content,
    tags,
    content='knowledge_items',
    content_rowid='rowid'
);

-- ============================================================================
-- 7. PROGRAMACIONES RECURRENTES, CONFIGURACIÓN Y AUDITORÍA
-- ============================================================================
CREATE TABLE schedules (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    cron_expression TEXT NOT NULL,           -- Evaluada por el Master Heartbeat Cron
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    target_agent_id TEXT NOT NULL REFERENCES agents(id),
    task_template_json TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    last_run_at TEXT,
    next_run_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_schedules_due ON schedules(enabled, next_run_at);

CREATE TABLE system_settings (
    key TEXT PRIMARY KEY,                    -- ej: 'budget.daily_usd', 'budget.monthly_usd', 'system.global_pause'
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE audit_logs (
    id TEXT PRIMARY KEY,
    actor_type TEXT NOT NULL CHECK (actor_type IN ('OWNER', 'AGENT', 'SYSTEM', 'WEBHOOK')),
    actor_id TEXT NOT NULL,
    action TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id TEXT,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_audit_created ON audit_logs(created_at DESC);
```

---

## 3. Estrategia de Archivado y Mantenimiento de D1

Para mantener la base de datos rápida y muy por debajo del límite de **500 MB (Free)** o **10 GB (Paid)**:
- Un job mensual programado exporta registros de `llm_usage_logs`, `task_steps` y `audit_logs` con antigüedad mayor a **90 días** hacia **Cloudflare R2** (`archives/YYYY-MM/<tabla>.jsonl.gz`), mantiene únicamente agregados mensuales en D1 y purga los registros crudos antiguos.
- Los triggers de sincronización mantienen `knowledge_fts` actualizado automáticamente en `INSERT`/`UPDATE`/`DELETE` de `knowledge_items`.
