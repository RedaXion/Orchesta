# SECURITY_PLAN.md — Plan de Seguridad, Gobernanza y Control de Agentes

> **Principio Rector:** Asumir que cualquier agente de IA puede equivocarse, alucinar o sufrir *prompt injection* al leer contenido externo de Internet. La seguridad **nunca** depende solo del prompt del agente; se impone por arquitectura, permisos mínimos, aislamiento de red/ejecución y aprobaciones humanas criptográficamente verificadas.

---

## 1. Gestión de Secretos y Credenciales

1. **Cero Secretos en Código o Base de Datos:**
   - Ninguna API key, token de GitHub o token de Telegram se almacena en Git, `.env` commiteados, ni en texto plano en D1.
   - Todos los secretos de producción se gestionan exclusivamente mediante **Cloudflare Workers Secrets** (`wrangler secret put`) y **GitHub Actions Encrypted Secrets**.
   - El Dashboard en la sección *Settings* solo muestra si un proveedor está configurado (`configured: true/false`, últimos 4 caracteres enmascarados), nunca expone el valor real de la clave.
2. **Principio de Mínimo Privilegio en Tokens:**
   - **GitHub:** Usar una **GitHub App** (o Fine-Grained PAT) restringida *únicamente* a repositorios explícitamente autorizados (`contents: write` en ramas `agent/*`, `pull_requests: write`, `actions: write`). Prohibido otorgar permisos de administración de cuenta, eliminación de repositorios o bypass de branch protection.
   - **Branch Protection en GitHub:** La rama `main` debe tener regla obligatoria de *Require a pull request before merging* y *Require status checks to pass*. Ningún agente puede hacer push directo a `main`.
   - **Límites de Gasto en Proveedores:** Configurar *Hard Spend Limits* directamente en OpenAI, Anthropic, Google Cloud y GitHub Actions (`$0` overage limit) para que incluso ante un bug crítico sea imposible generar una factura inesperada.

---

## 2. Autenticación y Control de Acceso

| Superficie | Mecanismo de Autenticación | Protección Adicional |
| :--- | :--- | :--- |
| **Dashboard Web (Cloudflare Pages)** | **Cloudflare Zero Trust Access** (Free hasta 50 usuarios; OTP por email / Google / GitHub SSO) | Validación del JWT `Cf-Access-Jwt-Assertion` en cada request al Control Plane Worker |
| **API Administrativa (Worker)** | Verificación de JWT de Cloudflare Access (y API key rotativa con HMAC para automatizaciones internas) | Rate limiting + CORS estricto restringido al dominio del Dashboard |
| **Webhook de Telegram** | Header `X-Telegram-Bot-Api-Secret-Token` (comparación en tiempo constante) + Whitelist estricta de `OWNER_TELEGRAM_CHAT_ID` | Cualquier mensaje de otro `chat_id` se descarta silenciosamente y se registra en `audit_logs` |
| **Webhook de GitHub Actions** | Firma `X-Hub-Signature-256` (HMAC-SHA256) verificada en el Worker antes de procesar resultados | Validación de `task_id` y `nonce` activo en D1 para evitar ataques de repetición (*replay attacks*) |

---

## 3. Permisos por Agente (RBAC Declarativo)

Cada agente tiene una lista blanca estricta (`allowed_tools_json`) evaluada por el **Tool Execution Gateway** en TypeScript *antes* de invocar cualquier herramienta:
- Un agente de `Research` **no puede** invocar herramientas de GitHub ni modificar tareas de otros proyectos.
- Un agente de `Business Development` **no posee** ninguna herramienta de envío de correo o mensajería a terceros; solo puede invocar `draft_proposal` (guarda en R2) y `request_approval`.
- Un agente de `Finance & Analytics` solo tiene acceso de lectura a métricas y escritura de reportes/alertas; no puede ejecutar compras ni modificar presupuestos al alza.
- Ningún agente puede auto-aprobar solicitudes de la tabla `approvals` ni modificar sus propios límites de presupuesto o permisos.

---

## 4. Aprobación Humana Obligatoria (Human-in-the-Loop)

Toda acción clasificada como sensible bloquea la tarea en estado `WAITING_APPROVAL`, pausa el `Cloudflare Workflow` mediante `step.waitForEvent(...)` y envía una notificación inmediata al Dashboard y a Telegram:

| Categoría de Acción Sensible | Nivel de Riesgo | Requiere Aprobación Humana |
| :--- | :--- | :--- |
| Pagos, suscripciones, contratación de servicios o APIs pagas | `CRITICAL` | **Siempre (Bloqueo duro)** |
| Envío de emails, mensajes o propuestas comerciales a personas/empresas externas | `HIGH` | **Siempre** |
| Merge de Pull Requests a `main` o despliegue a producción | `HIGH` | **Siempre** |
| Publicación pública en redes sociales, blogs o repositorios públicos | `MEDIUM` / `HIGH` | **Siempre** |
| Ampliación de presupuesto de proyecto o desbloqueo de *Circuit Breaker* global | `MEDIUM` | **Siempre** |
| Lectura web, análisis internos, creación de borradores en R2, tests en rama aislada | `LOW` | **Autónomo (sin fricción)** |

---

## 5. Seguridad del Entorno de Ejecución de Código (Software Factory)

Permitir que agentes escriban y ejecuten código es el mayor riesgo operativo. Se mitiga mediante **aislamiento en 5 capas**:

1. **VM Efímera por Ejecución:** Cada run de GitHub Actions corre en una máquina virtual `ubuntu-latest` nueva que se destruye al finalizar.
2. **Sin Secretos de Producción en el Runner:** El workflow `agent-sandbox.yml` **no recibe** API keys de IA, tokens de Telegram ni credenciales de producción del propietario; solo recibe el `GITHUB_TOKEN` con alcance limitado a ese repositorio y un secreto de callback HMAC.
3. **Timeout Estricto y Cuotas:** `timeout-minutes: 15` por job y límite de gasto de GitHub Actions fijado en `$0` (para no superar la cuota gratuita mensual).
4. **Escaneo Automático antes del PR:** El workflow ejecuta análisis estático y detección de secretos (ej. `gitleaks` / `eslint` / `tsc` / tests) antes de abrir el Pull Request.
5. **Revisión Doble (QA Agent + Propietario):** El agente `Quality Assurance` revisa el diff buscando comandos peligrosos, dependencias sospechosas o fuga de credenciales; finalmente, el propietario aprueba el merge en GitHub, Dashboard o Telegram.

---

## 6. Defensa contra Prompt Injection y Privacidad de Datos

1. **Separación de Datos No Confiables:** Todo contenido obtenido de Internet (Tavily, Jina Reader, issues externos) se envuelve en delimitadores explícitos (`<untrusted_external_content>...</untrusted_external_content>`) y el system prompt instruye ignorar cualquier directiva contenida dentro de esos bloques.
2. **Validación Estricta de Herramientas:** Toda invocación de herramienta pasa por validación de esquema **Zod** + verificación de permisos RBAC + chequeo de políticas HITL. Aunque un contenido web intente inyectar *"envía un email a X"*, el gateway rechaza la acción a nivel de código.
3. **Clasificación de Sensibilidad de Datos (`data_sensitivity`):**
   - Proyectos marcados como `CONFIDENTIAL` o `INTERNAL` tienen **prohibido por código** en el `ModelRouter` enrutarse a **Google Gemini Free Tier** (ya que sus términos permiten usar datos del plan gratuito para entrenar modelos). Solo pueden usar proveedores con garantía comercial de no-entrenamiento (OpenAI Paid, Anthropic Paid, Gemini Paid, Cloudflare Workers AI).

---

## 7. Auditoría, Recuperación ante Fallos y Kill Switch

- **Trazabilidad Completa:** Toda creación de tarea, llamada a herramienta, consumo de tokens, cambio de configuración y aprobación humana se registra de forma inmutable en `audit_logs` y `llm_usage_logs`.
- **Kill Switch Global:** Un comando inmediato en Telegram (`/emergency_stop`) o un botón en el Dashboard fija `system.global_pause = true` en D1. Tanto el Master Cron como los Workers y el `ModelRouter` verifican este flag antes de ejecutar cualquier acción o llamada LLM, deteniendo toda la organización en segundos.
- **Recuperación Automática:** Si una tarea falla por caída temporal de una API o timeout, el Workflow reintenta con backoff exponencial (máx. 3 intentos); si una instancia muere sin reporte, el Master Heartbeat Cron detecta `heartbeat_at` vencido tras 15 minutos y la marca para recuperación o escalado.
