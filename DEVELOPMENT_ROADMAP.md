# DEVELOPMENT_ROADMAP.md — Hoja de Ruta y Plan de Implementación

> **Metodología:** Construcción incremental orientada a un **MVP real, verificado en la nube con el computador apagado** antes de agregar complejidad. Ninguna fase se marca completa sin pruebas reales ejecutadas en Cloudflare.

---

## Resumen de Fases y Entregables

```mermaid
flowchart LR
    F0["Fase 0\nInvestigación y\nArquitectura\n(COMPLETADA)"] --> F1["Fase 1\nInfraestructura\nCloud y Core\n(Semanas 1-2)"]
    F1 --> F2["Fase 2\nPrimer Sistema\nMultiagente (MVP)\n(Semanas 3-4)"]
    F2 --> F3["Fase 3\nModel Router y\nCost Control\n(Semana 5)"]
    F3 --> F4["Fase 4\nDashboard Web\nde Control\n(Semanas 6-7)"]
    F4 --> F5["Fase 5\nBot Telegram\ny Aprobaciones\n(Semana 8)"]
    F5 --> F6["Fase 6\nCompañía Autónoma\nCompleta\n(Semanas 9-10)"]
```

---

## FASE 0: Investigación y Planificación (Actual — Pendiente Aprobación)
- [x] Investigación verificada de cuotas gratuitas, límites y precios (Cloudflare, GitHub Actions, Groq, Gemini, OpenRouter, OpenAI, Anthropic, Tavily, Jina, Supabase).
- [x] Diseño de arquitectura definitiva (`ARCHITECTURE.md`).
- [x] Comparativa técnica (`TECHNOLOGY_COMPARISON.md`).
- [x] Análisis financiero y control de costos (`COST_ANALYSIS.md`).
- [x] Esquema de base de datos D1 + FTS5 (`DATABASE_SCHEMA.md`).
- [x] Plan de seguridad (`SECURITY_PLAN.md`).
- [x] Hoja de ruta (`DEVELOPMENT_ROADMAP.md`).
- [ ] **Aprobación del propietario** para iniciar Fase 1 y confirmar modo inicial ($0 Bootstrap vs $5 Cloudflare Paid).

---

## FASE 1: Infraestructura Cloud y Motor de Tareas
**Objetivo:** Desplegar la columna vertebral serverless en Cloudflare y verificar operación autónoma 24/7 sin computador local.

### Tareas
1. Inicializar monorepo TypeScript (`apps/worker`, `apps/dashboard`, `packages/shared`) y repositorio Git privado en GitHub.
2. Configurar `wrangler.toml` con bindings reales: **D1**, **R2**, **Queues** (`task-queue` + `task-dlq`), **Workflows** (`AgentTaskWorkflow`) y **Cron Trigger** (`*/5 * * * *`).
3. Ejecutar migraciones iniciales de D1 (`DATABASE_SCHEMA.md`) y semilla de configuración + agentes base.
4. Implementar API Core con **Hono** (CRUD de proyectos, tareas, dependencias con validador DAG anti-ciclos, schedules y healthcheck).
5. Configurar autenticación inicial (Cloudflare Zero Trust Access / Bearer Token para API administrativa) y secretos vía `wrangler secret put`.
6. Implementar el **Master Heartbeat Cron** (evaluación de `schedules`, desbloqueo de tareas DAG y recuperación de tareas `RUNNING` colgadas).
7. Configurar pipeline de CI/CD con GitHub Actions para despliegue automático del Worker.

### Criterio de Verificación (Definition of Done)
- Crear una tarea programada, **apagar el computador local / cerrar Antigravity**, y verificar al día siguiente en D1/R2 que el Cron la disparó, la Queue la encoló y el Workflow la ejecutó y persistió resultados con 0 intervención humana.

---

## FASE 2: Primer Sistema Multiagente (MVP Funcional)
**Objetivo:** Poner en operación el núcleo de 4 agentes ejecutando un proyecto real de principio a fin.

### Agentes del MVP
1. **CEO / Orchestrator:** Recibe un objetivo, genera un DAG de subtareas (validado con Zod) y supervisa el cierre.
2. **Research & Intelligence:** Usa **Tavily** + **Jina Reader** para investigar un mercado/tema y guarda un informe estructurado en R2 + memoria FTS5 en D1.
3. **Software Factory:** Genera código a partir de una spec, dispara el workflow aislado `.github/workflows/agent-sandbox.yml`, ejecuta `lint` + `test` + `build` y abre un Pull Request real en GitHub.
4. **Quality Assurance (QA):** Audita el informe o el diff/resultados de pruebas del PR y decide `APPROVE` o `REQUEST_CHANGES` (máx. 2 ciclos).

### Capacidades Core
- Motor de ejecución de agentes en `AgentTaskWorkflow` con checkpoints por paso (`task_steps`), límite de turnos, límite de profundidad (`max_depth = 3`) y *doom-loop detector*.
- Recuperación automática ante errores transitorios y reanudación desde último checkpoint.
- Flujo de pausa `WAITING_APPROVAL` mediante `step.waitForEvent(...)`.

### Criterio de Verificación
- Dar un objetivo real (ej. *"Investiga herramientas open-source de monitoreo de precios y construye una utilidad CLI/Web mínima con pruebas unitarias"*) y verificar que el sistema crea el DAG, produce el informe en R2, abre un PR con tests pasando en GitHub y solicita aprobación humana para el merge.

---

## FASE 3: Model Router y Control de Costos
**Objetivo:** Operación multi-proveedor inteligente con garantía matemática de no exceder el presupuesto.

### Tareas
1. Implementar adaptadores unificados para: **Groq**, **Google Gemini**, **OpenRouter**, **Cloudflare Workers AI**, **OpenAI** y **Anthropic**.
2. Implementar `ModelRouter` con reglas por `complexity` (`LOW`/`MEDIUM`/`HIGH`), `data_sensitivity` (`PUBLIC`/`CONFIDENTIAL`) y disponibilidad del proveedor.
3. Implementar `BudgetGuard` atómico en D1 (límites por tarea, agente diario, proyecto, global diario y global mensual).
4. Implementar registro exhaustivo en `llm_usage_logs` (tokens in/out/cached, costo estimado USD, latencia, errores).
5. Implementar *Circuit Breaker* por proveedor (con fallback automático seguro) y por agente.
6. Integrar métricas deterministas de `Finance & Analytics` (consultas SQL de rentabilidad y anomalías de gasto).

### Criterio de Verificación
- Simular un error `429` en Groq y verificar conmutación automática a proveedor secundario; simular exceso de presupuesto de tarea ($0.01) y verificar bloqueo duro antes de la llamada LLM.

---

## FASE 4: Dashboard de Control Web
**Objetivo:** Interfaz rápida, limpia y responsiva alojada en **Cloudflare Pages** y protegida con **Cloudflare Zero Trust Access**.

### Módulos
1. **Overview:** Estado de la compañía, agentes activos, tareas por estado, errores recientes, gasto diario/mensual y feed de actividad.
2. **Agents:** Listado, estado (`ACTIVE`/`PAUSED`/`CIRCUIT_OPEN`), modelo asignado, rendimiento y consumo.
3. **Projects:** Creación de proyectos, objetivos, nivel de sensibilidad, presupuesto, grafo de progreso y descarga de entregables desde R2.
4. **Task Manager:** Tabla/Kanban de tareas, dependencias DAG, inspección paso a paso de `task_steps`, reintentar/cancelar.
5. **Approvals:** Bandeja de acciones sensibles pendientes con nivel de riesgo, payload completo y botones **Aprobar / Rechazar** (disparan `sendEvent` al Workflow pausado).
6. **Financial Control:** Gráficas de costo por proveedor, modelo, agente y proyecto + alertas y ajuste de presupuestos.
7. **Memory & Knowledge:** Buscador FTS5 sobre `knowledge_items`, visor de artefactos R2 e historial de decisiones.
8. **Settings:** Estado de proveedores (sin exponer valores de API keys), modelos habilitados, presupuestos globales, permisos y tabla de `schedules`.

---

## FASE 5: Integración con Telegram
**Objetivo:** Control remoto y notificaciones en tiempo real desde el teléfono.

### Tareas
1. Configurar webhook del bot en el Control Plane Worker con validación de `X-Telegram-Bot-Api-Secret-Token` y whitelist estricta de `OWNER_TELEGRAM_CHAT_ID`.
2. Implementar comandos:
   - `/status` — Resumen de compañía, tareas activas y gasto del día.
   - `/projects` — Listado de proyectos y progreso.
   - `/agents` — Estado de agentes y circuitos.
   - `/goal <objetivo>` — Crea proyecto y dispara al CEO.
   - `/task <proyecto> <descripción>` — Crea tarea puntual.
   - `/pause <proyecto_id>` / `/cancel <proyecto_id>` — Control inmediato.
   - `/approvals` — Lista aprobaciones pendientes.
3. Implementar botones inline (`Aprobar` / `Rechazar`) en notificaciones de acciones sensibles que actualizan D1 y reanudan el Workflow.
4. Configurar reporte diario automático (vía `schedules` en D1) con tareas completadas, errores y costo del día.

---

## FASE 6: Organización Autónoma Completa
**Objetivo:** Activar los 7 departamentos y ciclos periódicos autónomos con gobernanza.

### Tareas
1. Activar los departamentos restantes con sus herramientas y SOPs:
   - **Business Development:** Detección de oportunidades, investigación de empresas y redacción de propuestas en R2 (envío bloqueado detrás de `WAITING_APPROVAL`).
   - **Marketing & Growth:** Investigación SEO/keywords, calendarios editoriales y borradores de contenido.
   - **Finance & Analytics:** Informes semanales de costo/ROI y detección de anomalías.
2. Configurar ciclos periódicos en `schedules` (escaneo semanal de oportunidades, auditoría semanal de costos, archivado mensual de D1 → R2).
3. Evaluar e integrar opcionalmente **Cloudflare Vectorize + Workers AI** si la memoria organizacional supera el rendimiento de búsqueda lexical FTS5.
4. Pruebas de resiliencia de 7 días continuos en operación autónoma real.

---

## Primer MVP Propuesto (Alcance Exacto de Fases 1 + 2)

Para entregar valor real rápido sin sobre-ingeniería, el **Primer MVP** consistirá en:
- **Infraestructura:** Cloudflare Worker + D1 + R2 + Queues + Workflows + 1 Master Cron (100% en Free Tier = **$0/mes**).
- **4 Agentes Operativos:** CEO, Research, Software Factory (con GitHub Actions Sandbox) y QA.
- **2 Proveedores Iniciales:** Groq Free + Gemini Free (para tareas públicas) con `BudgetGuard` y logging completo en D1.
- **Interfaz Mínima Inicial:** API autenticada + notificaciones básicas por Telegram (antes de construir el Dashboard completo en Fase 4).
- **Prueba de Fuego:** Ejecutar un proyecto autónomo real de investigación + creación de código con PR verificado por tests, con el computador del propietario apagado.
