-- Migration 0007: Bidirectional Email Action Queue for Harmon (Archive, Trash, Mark Read, Create Draft)

CREATE TABLE IF NOT EXISTS email_actions (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL CHECK (provider IN ('GMAIL', 'OUTLOOK')),
    external_id TEXT NOT NULL DEFAULT '',
    action_type TEXT NOT NULL CHECK (action_type IN ('ARCHIVE', 'TRASH', 'MARK_READ', 'CREATE_DRAFT')),
    payload_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'DONE', 'FAILED')),
    error_message TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    executed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_email_actions_provider_status ON email_actions(provider, status, created_at ASC);
