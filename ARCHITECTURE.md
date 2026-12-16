# ARCHITECTURE.md — Autonomous AI Company (Orchesta)

> **Fase 0 — Diseño de Arquitectura Definitiva**  
> **Fecha:** Diciembre 2026  
> **Objetivo:** Compañía digital multiagente 100% cloud, serverless, orientada a eventos, persistente, segura y operable entre **USD 0 y USD 10 mensuales**, sin depender del computador local ni de Antigravity en ejecución.

---

## 1. Principios Arquitectónicos

1. **Zero-Server / Scale-to-Zero:** Ningún VPS ni proceso residente 24/7. Todo el cómputo se activa por eventos (HTTP, Queues, Cron Triggers, Workflows, GitHub Webhooks, Telegram Webhooks).
2. **Durabilidad por Checkpoints:** Las tareas complejas nunca dependen de una sola invocación HTTP. Se descomponen en pasos atómicos recuperables mediante **Cloudflare Workflows** + **Cloudflare Queues** + estado persistente en **Cloudflare D1**.
3. **Separación de Plano de Control y Plano de Ejecución de Código:**
   - **Plano de Control y Orquestación (Edge):** Cloudflare Workers + Workflows + D1 + R2.
   - **Plano de Ejecución de Código Aislado (Software Factory):** GitHub Actions (`ubuntu-latest` efímero) disparado vía `workflow_dispatch` con retorno por webhook firmado.
4. **Budget-First & Model Routing:** Ninguna llamada a un LLM se ejecuta sin pasar por el `ModelRouter` y el `BudgetGuard`, que validan límites por tarea, agente, proyecto, día y mes antes de gastar tokens.
5. **Human-in-the-Loop (HITL) Obligatorio para Acciones Sensibles:** Cualquier acción externa (envío de emails/mensajes a terceros, pagos, merges a `main`, despliegues a producción, compras o contratación de servicios) suspende la tarea en estado `WAITING_APPROVAL` hasta aprobación explícita desde el Dashboard o Telegram.
6. **Prevención Estructural de Loops Infinitos:** Grafo Acíclico Dirigido (DAG) para dependencias, límite estricto de profundidad de delegación (`max_depth = 3`), límite de turnos por tarea, detector de llamadas repetidas (*doom-loop detector*) y *circuit breakers*.

---

## 2. Diagrama de Componentes

```mermaid
flowchart TB
    subgraph Owner["Propietario (Humano)"]
        DASH["Dashboard Web\n(Cloudflare Pages - React/Vite)"]
        TG["Telegram App\n(Bot Autenticado)"]
    end

    subgraph EdgeAuth["Perímetro de Seguridad"]
        CF_ACCESS["Cloudflare Zero Trust Access\n(Free hasta 50 usuarios)"]
        TG_AUTH["Webhook Secret + Owner Chat ID"]
    end

    subgraph CF["Cloudflare Cloud (Plano de Control y Orquestación)"]
        API["Control Plane Worker\n(Hono / TypeScript API)"]
        CRON["Master Heartbeat Cron\n(*/5 * * * *)"]
        QUEUE["Cloudflare Queues\n(task-dispatch / retry / dlq)"]
        WF["Cloudflare Workflows\n(AgentTaskWorkflow\nCheckpoints + waitForEvent)"]
        ROUTER["Model Router & Budget Guard\n(Cost Control + Circuit Breaker)"]
        D1[("Cloudflare D1\n(SQLite + FTS5)\nEstado, Tareas, Costos, Memoria")]
        R2[("Cloudflare R2\nArtefactos, Reportes,\nLogs, Snapshots")]
        VEC[("Cloudflare Vectorize\n+ Workers AI Embeddings\n(Opcional Fase 2+)")]
    end

    subgraph AI["Proveedores de IA (Multi-Tier)"]
        FREE_AI["Tier 0 (Gratis / Público)\nGroq Free · Gemini Free\nOpenRouter :free · Workers AI"]
        ECON_AI["Tier 1 (Económico Privado)\nGPT-5 Nano / GPT-4o-mini\nClaude Haiku 5.5 · Gemini Paid Flash"]
        PRO_AI["Tier 2 (Complejo / Auditoría)\nClaude Sonnet 5/5.5\nGPT-5 / Gemini Pro"]
    end

    subgraph Tools["Herramientas Externas y Sandbox"]
        SEARCH["Web Research\nTavily (1k/mo free)\nJina Reader (10M tok free)"]
        GHA["Software Factory Sandbox\nGitHub Actions (ubuntu-latest)\nTests, Lint, Build, PRs"]
    end

    DASH --> CF_ACCESS --> API
    TG --> TG_AUTH --> API

    CRON -->|"Evalúa schedules,\ntareas pendientes\ny tareas colgadas"| D1
    CRON -->|"Encola tareas listas"| QUEUE
    API <--> D1
    API <--> R2
    API -->|"Dispara tareas /\nAprobaciones"| WF
    QUEUE -->|"Consume lotes"| WF

    WF <--> D1
    WF <--> R2
    WF <--> VEC
    WF --> ROUTER

    ROUTER --> FREE_AI
    ROUTER --> ECON_AI
    ROUTER --> PRO_AI

    WF --> SEARCH
    WF -->|"workflow_dispatch\n(Rama aislada)"| GHA
    GHA -->|"Webhook firmado\n(PR, logs, resultados)"| API
    WF -->|"Alertas y Aprobaciones"| TG
```

---

## 3. Stack Tecnológico Definitivo

| Capa | Tecnología Seleccionada | Rol | Plan Inicial |
| :--- | :--- | :--- | :--- |
| **Runtime & API** | Cloudflare Workers + TypeScript + Hono | API REST, webhooks Telegram/GitHub, consumidor de colas | Free ($0) / Paid ($5/mo) |
| **Orquestación Durable** | Cloudflare Workflows + Motor Propio TS | Ejecución multi-paso con checkpoints, reintentos y pausas HITL | Free (3k steps/día) / Paid ($5/mo) |
| **Colas de Eventos** | Cloudflare Queues | Desacoplamiento, paralelismo, backpressure y Dead Letter Queue | Free (10k ops/día) / Paid ($5/mo) |
| **Programación** | Cloudflare Cron Triggers (1–3 crons) | Heartbeat cada 5 min que consulta tabla `schedules` en D1 | Free (hasta 5 crons) |
| **Base de Datos** | Cloudflare D1 (SQLite + FTS5) | Proyectos, tareas, DAG, agentes, costos, memoria estructurada y búsqueda lexical | Free (5M reads/día, 100k writes/día, 5 GB) |
| **Almacenamiento** | Cloudflare R2 | Entregables, reportes Markdown/PDF, diffs, logs completos | Free (10 GB, $0 egress) |
| **Búsqueda Semántica** | D1 FTS5 (Fase 1–2) → Cloudflare Vectorize + Workers AI (Fase 3+) | Recuperación contextual de memoria organizacional y de proyecto | Free (5M dims Vectorize + 10k neurons/día) |
| **Sandbox de Software** | GitHub Actions (`ubuntu-latest`) | Compilación, ejecución de tests, linters y creación de PRs aislados | Free ($12/mo = ~2,000 min Linux privados; ilimitado en públicos) |
| **Dashboard Web** | Cloudflare Pages (React + Vite + Tailwind) | Interfaz de control, métricas, aprobaciones y configuración | Free (estático ilimitado) |
| **Autenticación** | Cloudflare Zero Trust Access + JWT/HMAC | Protección del Dashboard y verificación de webhooks | Free (hasta 50 usuarios) |
| **Notificaciones** | Telegram Bot API (Webhook en Worker) | Alertas, reportes diarios, comandos y botones inline de aprobación | Free ($0) |
| **Investigación Web** | Tavily API + Jina Reader (`r.jina.ai`) | Búsqueda web estructurada y extracción Markdown limpia | Free (1,000 créditos/mes Tavily + 10M tokens Jina) |

---

## 4. Estructura Organizacional de Agentes

Los agentes no son procesos corriendo 24/7; son **perfiles de ejecución declarativos** almacenados en la tabla `agents` (system prompt, herramientas permitidas, política de modelos, presupuesto diario/mensual, nivel de riesgo y permisos). Cuando una tarea entra en ejecución, el `AgentTaskWorkflow` instancia el perfil del agente correspondiente.

### Jerarquía y Permisos

```mermaid
flowchart TD
    OWNER["Propietario (Humano)\nAprobaciones + Objetivos + Presupuesto"]
    CEO["CEO / Master Orchestrator\nPlanificación, DAG, Priorización, Escalado"]

    RES["Research & Intelligence\nMercado, Competidores, Tendencias"]
    DEV["Software Factory\nCódigo, Tests, PRs vía GitHub Actions"]
    BIZ["Business Development\nProspección, Propuestas (Solo Borradores)"]
    MKT["Marketing & Growth\nSEO, Contenidos, Estrategia"]
    FIN["Finance & Analytics\nCostos, ROI, Alertas Presupuesto"]
    QA["Quality Assurance\nAuditoría, Seguridad, Verificación"]

    OWNER <--> CEO
    CEO --> RES
    CEO --> DEV
    CEO --> BIZ
    CEO --> MKT
    CEO --> FIN
    CEO --> QA
    QA -.->|"Rechaza y solicita\ncorrección (máx 2 ciclos)"| DEV
    QA -.->|"Audita entregables"| RES
    QA -.->|"Audita propuestas"| BIZ
```

| Departamento | Herramientas Permitidas | Acciones Prohibidas sin Aprobación Humana | Tier de Modelo por Defecto |
| :--- | :--- | :--- | :--- |
| **CEO / Orchestrator** | `create_project`, `create_task`, `delegate_task`, `read_memory`, `request_approval`, `notify_owner` | Modificar presupuestos globales, aprobar acciones sensibles | Tier 1 (planificación normal) / Tier 2 (estrategia crítica) |
| **Research & Intelligence** | `web_search` (Tavily), `fetch_markdown` (Jina), `write_artifact` (R2), `save_memory` | Publicar información externa, gastar en APIs pagas fuera de cuota | Tier 0/1 |
| **Software Factory** | `github_read_repo`, `github_dispatch_sandbox`, `github_open_pr`, `write_artifact` | `git push` directo a `main`, merge a producción, cambiar secretos | Tier 1 (implementación) / Tier 2 (arquitectura/debug difícil) |
| **Business Development** | `web_search`, `fetch_markdown`, `read_memory`, `draft_proposal` (R2) | **Enviar emails, mensajes o propuestas a clientes reales** | Tier 0/1 |
| **Marketing & Growth** | `web_search`, `write_artifact`, `read_memory` | Publicar en redes, lanzar campañas pagas | Tier 0/1 |
| **Finance & Analytics** | `query_usage_metrics` (D1), `generate_financial_report`, `trigger_budget_alert` | Realizar pagos o contratar servicios | Tier 0 (cálculos deterministas en SQL + resumen LLM) |
| **Quality Assurance** | `read_artifact`, `github_read_pr`, `github_run_tests`, `approve_deliverable`, `reject_deliverable` | Aprobar despliegues a producción sin visto bueno del propietario | Tier 2 (auditoría crítica) / Tier 1 (checks estándar) |

---

## 5. Flujo de Ejecución Autónoma (Event-Driven & Durable)

### 5.1 Máquina de Estados de una Tarea

```mermaid
stateDiagram-v2
    [*] --> PENDING
    PENDING --> ASSIGNED: Dependencias resueltas\n(Cron / Event Dispatcher)
    ASSIGNED --> RUNNING: Worker / Workflow toma la tarea
    RUNNING --> WAITING_APPROVAL: Acción sensible detectada\n(Workflow pause via waitForEvent)
    WAITING_APPROVAL --> RUNNING: Propietario aprueba\n(Dashboard / Telegram)
    WAITING_APPROVAL --> CANCELLED: Propietario rechaza
    RUNNING --> COMPLETED: Objetivo verificable cumplido\n(+ QA aprobado si aplica)
    RUNNING --> PENDING: Error transitorio\n(Retry con backoff < max_retries)
    RUNNING --> FAILED: max_retries excedido /\nPresupuesto agotado / Loop detectado
    PENDING --> CANCELLED: Cancelación manual o proyecto pausado
    ASSIGNED --> CANCELLED: Cancelación manual
```

### 5.2 Cómo Funciona Sin Servidores Activos

1. **Entrada de Objetivo:** El propietario crea un objetivo en el Dashboard o vía Telegram (`/goal ...`). El Control Plane Worker crea el registro en `projects`, crea una tarea raíz para el CEO (`PENDING`) y la envía a `Cloudflare Queues`.
2. **Descomposición (CEO):** Un `AgentTaskWorkflow` consume la tarea. En `step.do('plan')` llama al `ModelRouter`, genera un plan estructurado (JSON validado con Zod) con subtareas y sus dependencias (DAG), valida que no existan ciclos y las inserta en D1.
3. **Ejecución Paralela:** Las subtareas sin dependencias bloqueantes se encolan inmediatamente en `Cloudflare Queues` y se ejecutan en paralelo en instancias independientes de `AgentTaskWorkflow`.
4. **Cómputo sin Límite de CPU por Espera de LLM:** En Cloudflare Workers, el tiempo de `await fetch()` hacia APIs de IA o búsqueda consume **0 ms de CPU time** (solo *wall clock time*). Además, cada turno del agente es un `step.do(...)` independiente dentro del Workflow, por lo que nunca se acumula una ejecución larga monolítica.
5. **Checkpoints y Recuperación:** Si un proveedor de IA devuelve `429` o `500`, el paso falla y el Workflow reintenta automáticamente con *exponential backoff* (o hace fallback a otro proveedor en el `ModelRouter`) sin perder los pasos ya completados ni repetir tokens gastados.
6. **Master Heartbeat Cron (`*/5 * * * *`):** Cada 5 minutos, un único Cron Trigger ejecuta un script liviano que:
   - Revisa la tabla `schedules` (tareas recurrentes como reportes diarios o escaneos semanales) y crea tareas nuevas cuando `next_run_at <= now`.
   - Desbloquea tareas `PENDING` cuyas dependencias ya están `COMPLETED`.
   - Detecta tareas `RUNNING` con `heartbeat_at` vencido (recuperación ante fallos silenciosos).
   - Evalúa alertas de presupuesto y reinicia contadores diarios si cambió el día UTC.

---

## 6. Sistema de Memoria de 4 Niveles (Optimización de Contexto)

Para evitar enviar historiales gigantes en cada llamada de IA (principal causa de desperdicio de tokens), la memoria se organiza en 4 capas con recuperación selectiva:

1. **Memoria de Trabajo (Working Memory):**
   - Vive en el estado del `AgentTaskWorkflow` y en `task_steps` (D1).
   - Contiene únicamente el objetivo de la tarea actual, los últimos $N$ turnos (ventana deslizante, ej. $N = 6$) y un resumen comprimido de pasos anteriores si la tarea supera 6 turnos.
2. **Memoria de Proyecto (Project Memory):**
   - Metadatos, decisiones arquitectónicas (`decisions`) y resúmenes ejecutivos en D1; documentos extensos, especificaciones y entregables en R2.
   - Al iniciar una tarea, el agente recibe **solo el resumen del proyecto (< 800 tokens)** y un índice de artefactos disponibles; si necesita leer un documento completo, invoca la herramienta `read_artifact(id)`.
3. **Memoria Organizacional (Organizational Memory):**
   - Tabla `knowledge_items` en D1 con índice **SQLite FTS5** (y opcionalmente **Cloudflare Vectorize** en Fase 3+).
   - Almacena procedimientos estándar (SOPs), aprendizajes post-mortem, errores recurrentes y patrones validados. Se consulta bajo demanda con top-$K$ resultados ($K \le 5$).
4. **Memoria Histórica (Audit & Operations Log):**
   - Tablas `task_runs`, `llm_usage_logs` y `audit_logs` en D1 (con archivado mensual a R2 en formato JSONL para mantener D1 por debajo de los 500 MB gratuitos).
   - Nunca se inyecta en prompts; se consulta únicamente por `Finance & Analytics`, `QA` o el Dashboard.

---

## 7. Prevención de Loops Infinitos y Control de Ejecución

| Mecanismo | Regla Implementada | Acción al Dispararse |
| :--- | :--- | :--- |
| **Validación DAG** | Antes de insertar en `task_dependencies`, búsqueda DFS verifica ausencia de ciclos. | Rechaza la dependencia y registra error de planificación. |
| **Profundidad de Delegación** | Cada tarea hereda `delegation_depth = parent.delegation_depth + 1`. Límite duro: `MAX_DEPTH = 3`. | Impide delegar; el agente debe resolver o escalar al propietario. |
| **Límite de Turnos** | `max_steps` por tarea (default: 10, máximo configurable: 20). | Detiene la ejecución, guarda estado parcial y marca `FAILED` o escala. |
| **Doom-Loop Detector** | Hash SHA-256 de `(tool_name, normalized_args)` en la tarea actual. Si se repite 3 veces seguidas: | Corta el ciclo, inyecta advertencia o aborta tarea. |
| **Límite de Ciclos QA** | Una tarea rechazada por QA puede re-ejecutarse máximo `2` veces (`qa_revision_count <= 2`). | Si falla la 3ª vez, pasa a `WAITING_APPROVAL` para decisión humana. |
| **Budget Guard Atómico** | Antes de cada llamada LLM se verifica: `task_spend`, `agent_daily_spend`, `project_spend` y `global_monthly_spend`. | Bloquea la llamada (HTTP 402 interno), pausa tarea y notifica por Telegram. |
| **Circuit Breaker** | Si un proveedor o agente acumula 5 errores consecutivos en 10 minutos: | Abre el circuito (`OPEN`) durante 15 min, conmuta proveedor o pausa agente. |

---

## 8. Software Factory: Desarrollo de Aplicaciones Completas en la Nube

Dado que los agentes viven en Cloudflare Workers (sin filesystem persistente ni runtime de compilación), el desarrollo de software real funciona mediante **desacoplamiento seguro con GitHub Actions**:

1. **Planificación:** CEO + Software Factory redactan la especificación técnica y la guardan en R2.
2. **Creación de Rama:** El Worker usa la API REST de GitHub (con un Fine-Grained PAT o GitHub App con permisos limitados a repositorios autorizados) para crear una rama `agent/<project>/<task-id>`.
3. **Ejecución en Sandbox:** El Worker dispara el workflow `.github/workflows/agent-sandbox.yml` vía `workflow_dispatch` pasando el `task_id`, la rama y las instrucciones/parches.
4. **Entorno Aislado (GitHub Actions `ubuntu-latest`):**
   - Contenedor efímero sin acceso a secretos de producción del propietario.
   - Timeout estricto (ej. `timeout-minutes: 15`).
   - Aplica cambios, instala dependencias, ejecuta `lint`, `typecheck`, `test` y `build`.
   - Sube el resumen de resultados y abre un **Pull Request** contra `main`.
   - Envía un webhook firmado (HMAC-SHA256) al Control Plane Worker con el estado, logs resumidos y URL del PR.
5. **Auditoría QA y Aprobación:** El agente `Quality Assurance` lee el diff del PR y los resultados de pruebas. Si aprueba, la tarea pasa a `WAITING_APPROVAL` para que el propietario revise y autorice el merge/despliegue.

---

## 9. Escalabilidad Futura (De $0–10/mes a Compañía Grande)

Esta arquitectura escala horizontalmente sin reescrituras:

1. **Etapa 1 ($0/mes — Bootstrap):** Cloudflare Free Tier (Workers, D1, R2, Queues 10k/día, Workflows 3k steps/día, Pages, Zero Trust) + Modelos Free Tier (Groq, Gemini Free para tareas públicas, OpenRouter `:free`) + GitHub Actions Free.
2. **Etapa 2 ($5–10/mes — Producción Autónoma):** Upgrade a **Cloudflare Workers Paid ($5/mes)** que desbloquea 10M req/mes, 25B D1 reads/mes, 500k Workflow steps/mes, 1M Queue ops/mes y 1,000 Crons + **$3–5/mes en APIs de IA pagas** (OpenRouter/OpenAI/Anthropic/Gemini Paid con privacidad comercial).
3. **Etapa 3 ($20–100/mes — Escala Comercial):**
   - Sharding natural en D1 (1 base de datos por departamento o cliente; Workers Paid incluye 100,000 DBs).
   - Activación completa de **Cloudflare Vectorize** para RAG organizacional a gran escala.
   - Adición de **Cloudflare Containers** o **E2B / Fly Machines** bajo demanda solo si los proyectos de Software Factory requieren sandboxes interactivos con tiempo de respuesta < 5 segundos.
   - Múltiples instancias especializadas por vertical de negocio consumiendo colas dedicadas por departamento.
