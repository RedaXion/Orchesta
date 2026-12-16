# COST_ANALYSIS.md — Análisis Financiero, Presupuestos y Control de Costos

> **Objetivo de Costo Inicial:** USD 0 – USD 10 mensuales.  
> Todos los cálculos se basan en tarifas y cuotas gratuitas verificadas (2025–2026).

---

## 1. Escenarios Operativos de Costo Mensual

Proponemos **tres perfiles operativos** sobre exactamente la misma base de código (el cambio entre perfiles es solo configuración de plan y reglas del `ModelRouter`):

### Escenario A: Modo Bootstrap ($0.00 / mes)
Ideal para Fases 1 a 4, pruebas continuas, investigación pública y operación inicial de bajo volumen.

| Componente | Plan | Cuota Mensual Estimada | Costo Mensual |
| :--- | :--- | :--- | :--- |
| Cloudflare Workers + Cron | Free | Hasta 3M req/mes (100k/día), 5 crons | **$0.00** |
| Cloudflare Workflows | Free | Hasta ~90,000 steps/mes (3k/día) | **$0.00** |
| Cloudflare Queues | Free | Hasta ~300,000 ops/mes (10k/día) | **$0.00** |
| Cloudflare D1 (SQLite) | Free | 150M reads/mes (5M/día), 3M writes/mes (100k/día), 5 GB | **$0.00** |
| Cloudflare R2 | Free | 10 GB storage, 1M writes, 10M reads, $0 egress | **$0.00** |
| Cloudflare Pages + Zero Trust | Free | Dashboard ilimitado + 50 usuarios | **$0.00** |
| GitHub Actions (Software Factory) | Free | ~2,000 min Linux/mes privados (ilimitado públicos) | **$0.00** |
| Telegram Bot API | Free | Ilimitado | **$0.00** |
| Tavily + Jina Reader | Free | 1,000 búsquedas/mes + 10M tokens extracción | **$0.00** |
| LLMs (Groq Free + Gemini Free + OpenRouter `:free` + Workers AI) | Free | ~200k TPD Groq + cuotas Gemini Flash + 50 RPD OpenRouter + 10k neurons/día | **$0.00** |
| **TOTAL ESCENARIO A** | | | **$0.00 / mes** |

> **Limitación del Escenario A:** No se deben enviar secretos comerciales ni datos privados de clientes a Gemini Free Tier (puede usar datos para entrenamiento). Los límites RPM/TPD restringen el paralelismo alto.

---

### Escenario B: Producción Autónoma Recomendada ($8.00 – $10.00 / mes)
Configuración óptima para operación comercial real 24/7 con privacidad de datos, alta confiabilidad y margen de cómputo amplio.

| Componente | Plan | Capacidad Incluida | Costo Mensual |
| :--- | :--- | :--- | :--- |
| **Cloudflare Workers Paid** | Paid Base | 10M req, 30M CPU-ms, 25B D1 reads, 50M D1 writes, **500k Workflow steps**, **1M Queue ops**, 1,000 Crons, 10 GB R2 gratis | **$5.00** |
| Cloudflare Pages + Zero Trust + GitHub Actions + Telegram + Tavily/Jina | Free | Igual que Escenario A | **$0.00** |
| **Presupuesto LLM Híbrido** (OpenAI `GPT-5 Nano` / Anthropic `Claude Haiku 5.5` + escalado puntual a `Claude Sonnet 5.5` / `GPT-5`) | Pay-as-you-go (con hard cap) | Ver desglose de volumen en Sección 2 | **$3.00 – $5.00** |
| **TOTAL ESCENARIO B** | | | **$8.00 – $10.00 / mes** |

*Nota estratégica sobre OpenRouter:* Realizar una carga única de **$10** en OpenRouter (no mensual, saldo que dura varios meses) desbloquea automáticamente **1,000 solicitudes gratuitas/día** en modelos `:free` mientras ese saldo también sirve como bolsa compartida para modelos premium bajo demanda.

---

### Escenario C: Escala Intermedia ($20.00 – $35.00 / mes — Referencia Futura)
Para una compañía con 10+ proyectos simultáneos y entregas diarias de software y propuestas:
- Cloudflare Paid + pequeños overages: ~$6–$8/mes.
- Presupuesto LLM comercial (80% modelos económicos + 20% modelos frontier con Prompt Caching y Batch API 50% off): ~$15–$25/mes.
- Búsqueda web extra (Tavily Pay-as-you-go a $0.008/crédito): ~$2/mes.

---

## 2. ¿Cuánto Trabajo Real Compran $4.00/mes en Tokens?

Con una arquitectura disciplinada de **Model Routing** (80% Tier 0/1, 20% Tier 2) y **Memoria Selectiva**:

| Tipo de Tarea | Modelo Sugerido | Tokens Promedio (In / Out) | Costo por Ejecución | Ejecuciones con $1.00 |
| :--- | :--- | :--- | :--- | :--- |
| Clasificación / Routing / Extracción | Groq Free o `GPT-5 Nano` ($0.05/$0.40) | 1,500 / 300 | **$0.0002** | ~5,000 |
| Resumen de investigación / Borrador | `Claude Haiku 5.5` ($0.10/$0.50) | 6,000 / 1,500 | **$0.00135** | ~740 |
| Planificación de proyecto (CEO) | `GPT-5 Mini` ($0.25/$2.00) | 4,000 / 2,000 | **$0.0050** | ~200 |
| Implementación de feature (Software Factory) | `Claude Haiku 5.5` + `Claude Sonnet 5.5` (mix) | 15,000 / 4,000 | **$0.025 – $0.07** | ~15 – 40 |
| Auditoría crítica QA / Seguridad | `Claude Sonnet 5.5` ($2.00/$10.00) | 12,000 / 2,000 | **$0.044** | ~22 |

**Resultado:** Con apenas **$4.00/mes** en presupuesto LLM + uso inteligente de cuotas gratuitas (Groq/OpenRouter/Workers AI) para tareas no sensibles, la compañía puede ejecutar cómodamente **entre 1,500 y 3,000 turnos de agentes al mes** (equivalente a decenas de informes, análisis de mercado, propuestas y Pull Requests auditados).

---

## 3. Estrategias Técnicas para Evitar Consumo Innecesario de Tokens

1. **Enrutamiento por Complejidad y Sensibilidad (`ModelRouter`):**
   - `complexity = low` + `data_sensitivity = public` → **Tier 0** (Groq Free / OpenRouter `:free` / Workers AI).
   - `complexity = low/medium` + `data_sensitivity = private` → **Tier 1** (`GPT-5 Nano` o `Claude Haiku 5.5`).
   - `complexity = high` (arquitectura, debugging complejo, auditoría QA) → **Tier 2** (`Claude Sonnet 5.5` o `GPT-5`).
2. **Prohibición de Historial Completo en Prompts:**
   - Solo se envían los últimos 6 turnos de la tarea + resumen estructurado (< 800 tokens).
3. **Extracción Limpia con Jina Reader:**
   - Nunca inyectar HTML crudo de páginas web al LLM; convertir primero a Markdown limpio y truncar a secciones relevantes.
4. **Cómputo Determinista Fuera del LLM:**
   - Métricas financieras, conteos de tareas, validaciones de esquemas (Zod), detección de ciclos DAG y alertas de presupuesto se ejecutan en **TypeScript + SQL (D1)** con costo de **$0 en tokens**.
5. **Salidas Estructuradas y Concisas:**
   - `max_tokens` explícito en cada llamada según el tipo de tarea (evita divagaciones costosas).
6. **Prompt Caching y Batch API:**
   - En tareas recurrentes no urgentes (ej. análisis nocturno de tendencias o reportes diarios), usar **Batch API (50% de descuento)** y **Prompt Caching (hasta 90% de descuento en system prompts largos)**.
7. **Fallbacks Seguros:**
   - En OpenRouter, nunca mezclar modelos `:free` con modelos pagos en el mismo array de fallback automático sin validación previa del `BudgetGuard`.

---

## 4. Sistema de Límites y Circuit Breakers Financieros

El `BudgetGuard` consulta D1 de forma atómica antes de cada llamada LLM:

| Nivel de Límite | Valor Default (Modo $10/mes) | Acción al 80% | Acción al 100% |
| :--- | :--- | :--- | :--- |
| **Por Tarea (`task.max_budget_usd`)** | $0.15 (configurable) | Log de advertencia | Aborta tarea (`FAILED: BUDGET_EXCEEDED`), notifica a CEO |
| **Por Agente (Diario)** | $0.25 / día | Degrada automáticamente a Tier 0/1 | Pausa nuevas tareas del agente hasta 00:00 UTC |
| **Por Proyecto** | $1.50 (configurable) | Alerta al propietario por Telegram | Pausa el proyecto y solicita ampliación vía `WAITING_APPROVAL` |
| **Global Diario** | $0.40 / día | Alerta por Telegram + modo ahorro (solo Tier 0/1) | Activa `GLOBAL_CIRCUIT_BREAKER`, detiene llamadas pagas |
| **Global Mensual** | $5.00 / mes (LLM) | Alerta por Telegram | Bloqueo duro de proveedores pagos hasta aprobación manual |

Además, se configuran **Hard Spend Limits en las consolas de cada proveedor** (OpenAI, Anthropic, Google Cloud Billing, GitHub Actions spending limit = $0) como segunda línea de defensa externa a nuestro código.
