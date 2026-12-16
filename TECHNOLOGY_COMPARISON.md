# TECHNOLOGY_COMPARISON.md — Evaluación Técnica y Comparativa

> **Fase 0 — Investigación de Tecnologías, Límites Reales y Selección del Stack**  
> Todos los límites, cuotas y políticas documentados corresponden a las condiciones vigentes verificadas (2025–2026).

---

## 1. Infraestructura Cloud Serverless

| Servicio / Plataforma | Plan Gratuito (Límites Verificados) | Plan Pago Base | Política de Inactividad / Suspensión | Veredicto para Orchesta |
| :--- | :--- | :--- | :--- | :--- |
| **Cloudflare Workers** | 100,000 req/día; **10 ms CPU time/req** (`await fetch()` consume **0 ms CPU**); egress $0 | **$5/mes** (10M req, 30M CPU-ms/mes) | **Nunca se pausa** (scale-to-zero instantáneo) | **SELECCIONADO (Core Compute)** |
| **Cloudflare Workflows** | Comparte req de Workers; **3,000 steps/día**; 1 GB estado; retención 3 días | Incluido en $5/mes (**500,000 steps/mes**, retención 7 días) | Nunca se pausa | **SELECCIONADO (Orquestación Durable)** |
| **Cloudflare Queues** | **10,000 ops/día**; retención 24h | Incluido en $5/mes (**1M ops/mes**, retención hasta 14 días) | Nunca se pausa | **SELECCIONADO (Bus de Eventos / Tareas)** |
| **Cloudflare Cron Triggers** | **5 crons por cuenta** (intervalo mín. 1 min) | Incluido en $5/mes (1,000 crons) | Nunca se pausa | **SELECCIONADO (Master Heartbeat Cron)** |
| **Cloudflare Pages** | Estático ilimitado; 500 builds/mes; 100k Functions req/día | Incluido en $5/mes | Nunca se pausa | **SELECCIONADO (Dashboard Web)** |
| **Cloudflare R2** | **10 GB/mes**; 1M Class A ops; 10M Class B ops; **$0 egress** | $0.0185/GB-mes; $0 egress | Nunca se pausa | **SELECCIONADO (Artefactos y Logs)** |
| **Cloudflare Zero Trust Access** | **50 usuarios gratis**; logs 24h | $7/usuario/mes (si > 50) | Bloquea nuevos asientos al llegar a 50 (sin cobro automático) | **SELECCIONADO (Autenticación Dashboard)** |
| **GitHub Actions** | Públicos: **ilimitado**. Privados: **$12/mes incluidos (~2,000 min Linux)**; 500 MB artifacts; 6h máx/job; 20 concurrentes | $0.006/min Linux extra (límite de gasto configurable a $0) | Sin pausa; si se agota la cuota con límite $0, detiene jobs sin cobrar | **SELECCIONADO (Sandbox Software Factory)** |
| **VPS tradicional (DigitalOcean/Hetzner)** | No tiene free tier permanente real | $4–$6/mes mínimo + mantenimiento OS/seguridad | Requiere administración continua | **DESCARTADO** (Viola restricción serverless) |

### Nota Crítica sobre Cloudflare Workers (CPU Time vs Wall Clock Time)
Un error común al diseñar agentes en Workers es asumir que el límite de 10 ms de CPU del Free Tier impide llamar a LLMs que tardan 5–15 segundos. En realidad, en el runtime V8 de Cloudflare, **`await fetch()` pausa el contador de CPU time (consume 0 ms de CPU)** mientras espera la respuesta de red. Solo el parsing de JSON y la lógica JS consumen CPU (típicamente < 2 ms). Combinado con **Cloudflare Workflows**, cada paso del agente corre en su propia invocación con checkpoints persistentes, evitando timeouts de conexión larga.

---

## 2. Persistencia y Memoria

| Opción | Plan Gratuito Verificado | Ventajas | Riesgos / Limitaciones Reales | Decisión |
| :--- | :--- | :--- | :--- | :--- |
| **Cloudflare D1 (SQLite + FTS5)** | 5M row reads/día; 100k row writes/día; **5 GB total** (500 MB/DB, hasta 10 DBs) | **Nunca se pausa por inactividad**; latencia sub-ms desde Workers; SQLite FTS5 incluido para búsqueda textual sin costo extra; $5/mes Paid sube a 25B reads y 50M writes | Límite duro diario en Free (error `D1_ERROR` hasta 00:00 UTC); requiere buenos índices para no escanear tablas completas | **SELECCIONADO (DB Principal + Memoria Estructurada)** |
| **Supabase (PostgreSQL)** | 500 MB DB; 5 GB egress/mes; 50k Auth MAU; 1 GB storage | Postgres completo, pgvector, Auth y Realtime integrados | **SE PAUSA AUTOMÁTICAMENTE tras 7 días de inactividad** en Free Tier (requiere restauración manual en dashboard). Pro cuesta **$25/mes** | **DESCARTADO para Core** (Riesgo crítico de pausa y salto a $25/mes) |
| **Cloudflare Vectorize** | 5M dimensiones almacenadas (~6,500 vectores de 768-dim); 30M dims consultadas/mes | Integración nativa con Workers y Workers AI (10k neurons/día gratis para embeddings) | Capacidad ajustada en Free Tier; innecesario para MVP inicial si tenemos D1 FTS5 | **OPCIONAL (Fase 3+ para RAG Semántico)** |
| **Cloudflare R2** | 10 GB almacenamiento; $0 egress | Ideal para documentos largos, reportes, código y archivo histórico JSONL | No es consultable por SQL (se indexa desde D1) | **SELECCIONADO (Blob Storage / Memoria de Proyecto)** |

---

## 3. Frameworks de Orquestación Multiagente

| Framework | Lenguaje | Compatibilidad Cloudflare Workers | Control de Costos y Estado | Veredicto |
| :--- | :--- | :--- | :--- | :--- |
| **Motor Propio TypeScript sobre Cloudflare Workflows + Queues + D1** | TypeScript | **Nativa (100%)** — Bundle mínimo (< 50 KB), cold start < 5 ms | Control total: `ModelRouter`, `BudgetGuard` atómico, DAG en SQL, `waitForEvent` nativo para HITL, sin vendor lock-in | **SELECCIONADO** |
| **OpenAI Agents SDK (`openai-agents-js`)** | TypeScript / Python | **Alta** — Liviano y compatible con V8/fetch | Optimizado para ecosistema OpenAI; persistencia y enrutamiento multi-proveedor deben construirse igual | **REFERENCIA DE PATRONES** (Adoptamos su diseño de handoffs y guardrails, pero con adaptador agnóstico de proveedor) |
| **LangGraph (`langgraph.js`)** | Python / TypeScript | **Media-Baja** — Árbol de dependencias pesado para V8 isolates; checkpointers pensados para Postgres/Redis | Duplica innecesariamente la capa de checkpoints que ya provee Cloudflare Workflows | **DESCARTADO** |
| **CrewAI** | Python | **Incompatible** — Requiere runtime Python persistente o contenedores pagos | Abstracciones rígidas y difíciles de auditar en consumo de tokens | **DESCARTADO** |

---

## 4. Proveedores de Inteligencia Artificial (LLMs)

> **Advertencia Importante:** Una suscripción de **ChatGPT Plus ($20/mes)** NO incluye créditos ni acceso gratuito a la OpenAI API; la facturación de la API es completamente independiente.

| Proveedor | Cuota Gratuita Verificada | Privacidad / Uso Comercial en Free Tier | Precios Pago (por 1M tokens In / Out) | Rol en el Model Router |
| :--- | :--- | :--- | :--- | :--- |
| **Groq API** | Permanente (sin tarjeta): ~10–30 RPM, 100–1,000 RPD, ~8k TPM, **200k TPD** (modelos abiertos) | Apto para prototipado y tareas ligeras; revisar política de retención en consola (`console.groq.com`) | Modelos 20B: ~$0.075–$0.15 in; 120B: ~$0.33–$0.80 in (50% off Batch) | **Tier 0 (Clasificación rápida, routing, extracción JSON)** |
| **Google Gemini API (AI Studio)** | Permanente (sin tarjeta): modelos Flash / Flash-Lite, ~5–15 RPM, límites por proyecto (no por API key) | **PRECAUCIÓN CRÍTICA:** En Free Tier, Google **puede usar los datos para entrenar/mejorar productos**. NO usar para datos confidenciales o clientes. Paid Tier sí garantiza privacidad | Flash (3.8 / 4 Hydrogen): ~$0.75–$1.50 in / $3.75–$7.50 out. Pro/Flagship: ~$1.50–$3.00+ in / $10–$15+ out (50% off Batch, ~95% off Context Cache) | **Tier 0 (Solo investigación pública)** / **Tier 1–2 en Paid (Contextos largos)** |
| **OpenRouter** | Modelos `:free`: **20 RPM**, **50 RPD** gratis. Con **$10 en créditos comprados (una sola vez)**: sube a **1,000 RPD gratis** | Depende del proveedor subyacente de cada modelo `:free` (configurable por política de privacidad en OpenRouter) | Pass-through sin markup (~5.5% fee al cargar créditos). Acceso unificado a 100+ modelos | **Tier 0 (Fallback gratuito)** + **Gateway unificado para Tier 1/2** |
| **Cloudflare Workers AI** | **10,000 Neurons/día** (reset 00:00 UTC; error 429 al agotar, sin cobro) | Privado dentro de infraestructura Cloudflare | Pay-as-you-go tras 10k neurons/día | **Embeddings y clasificación ultra-ligera** |
| **OpenAI API** | **No tiene free tier permanente** (requiere créditos prepagos) | **Privacidad comercial garantizada** (no entrena con datos API por defecto) | `GPT-5 Nano`: **$0.05 / $0.40**; `GPT-4o-mini`: **$0.15 / $0.60**; `GPT-5 Mini`: **$0.25 / $2.00**; `GPT-5`: **$1.25 / $10.00** | **Tier 1 (Trabajo diario económico y privado)** / **Tier 2** |
| **Anthropic API** | **No tiene free tier permanente** (requiere créditos prepagos) | **Privacidad comercial garantizada** | `Claude Haiku 5.5` (≤100k): **$0.10 / $0.50**; `Claude Sonnet 5/5.5`: **$2.00 / $10.00** (hasta 90% off Prompt Cache, 50% off Batch) | **Tier 1 (Haiku 5.5)** / **Tier 2 (Sonnet para código complejo y auditoría QA)** |

---

## 5. Proveedores de Investigación Web (Research Agent)

| Proveedor | Cuota Gratuita Verificada | Tarjeta Requerida | Uso Recomendado |
| :--- | :--- | :--- | :--- |
| **Tavily AI Search** | **1,000 créditos/mes** renovables (1 crédito = búsqueda básica; 100 RPM) | No | **Primario para búsquedas web de agentes** |
| **Jina Reader (`r.jina.ai`)** | **10M tokens gratis** con API key (500 RPM) o 20 RPM sin key | No | **Primario para leer URLs en Markdown limpio** (ahorra 70–85% de tokens frente a HTML crudo) |
| **Serper (Google)** | 2,500 búsquedas **únicas** (no renueva mensual) | No | Fallback temporal o búsquedas puntuales |
| **Brave Search API** | $5/mes en créditos (~1,000 búsquedas/mes) | **Sí** (verificación anti-fraude) | Secundario opcional si se agota Tavily |

---

## 6. Conclusión de Selección

El stack **Cloudflare (Workers + Workflows + Queues + D1 + R2 + Pages + Zero Trust) + GitHub Actions + Telegram + Model Router Multi-Proveedor (Groq/Gemini/OpenRouter + OpenAI/Anthropic bajo demanda)** es el único que cumple simultáneamente:
- **Costo base de $0/mes** (y $5–10/mes en producción robusta).
- **Cero pausas por inactividad** y **cero servidores que mantener**.
- **Ejecución real de código y pruebas en VMs aisladas** sin pagar VPS.
- **Privacidad configurable** (separando tareas públicas en modelos gratuitos de tareas sensibles en APIs comerciales económicas).
