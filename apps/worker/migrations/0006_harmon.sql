-- Migration 0006: Harmon identity, archivable chat history, and chat attachments metadata

ALTER TABLE chat_messages ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
ALTER TABLE chat_messages ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]';

CREATE INDEX IF NOT EXISTS idx_chat_messages_archived_created ON chat_messages(archived, created_at DESC);

UPDATE agents SET name = 'Harmon — Agente Principal', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = 'ceo';

INSERT OR REPLACE INTO knowledge_items (id, scope, title, content, tags) VALUES
(
    'knw_harmon_identity',
    'ORGANIZATIONAL',
    'Identidad del Agente Principal: Harmon',
    'El agente principal de Orquesta se llama Harmon. Es el exocerebro y orquestador personal de Christopher. Tiene acceso real a la base de datos de Orquesta: puede completar y crear tareas, mover tareas al Foco de Hoy, registrar ingresos/egresos/deudas, abonar o saldar deudas, crear proyectos y guardar memorias. Los archivos adjuntos quedan guardados automaticamente en su memoria persistente.',
    'harmon,identity,agent'
);
