-- Migration 0005: Personal Finances (CLP) + Christopher's real profile, projects, recurring tasks, and debts/income

CREATE TABLE IF NOT EXISTS personal_finances (
    id TEXT PRIMARY KEY,
    entry_type TEXT NOT NULL CHECK (entry_type IN ('INCOME', 'EXPENSE', 'DEBT')),
    title TEXT NOT NULL,
    counterparty TEXT NOT NULL DEFAULT '',
    amount_clp INTEGER NOT NULL,
    recurrence TEXT NOT NULL DEFAULT 'ONCE' CHECK (recurrence IN ('ONCE', 'WEEKLY', 'MONTHLY')),
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PAID', 'CANCELLED')),
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_personal_finances_type_status ON personal_finances(entry_type, status);

-- Seed Christopher's core profile & organizational memory
INSERT OR IGNORE INTO knowledge_items (id, scope, title, content, tags) VALUES
(
    'knw_christopher_profile',
    'ORGANIZATIONAL',
    'Perfil del Propietario: Christopher Rodriguez Valdenegro',
    'Nombre: Christopher Rodriguez Valdenegro (llamarlo Christopher). Hombre de 22 anos, cumpleanos 6 de enero, vive en San Felipe, Chile. Cristiano evangelico neopentecostal apostolico de CCINT (Ministerios Ebenezer). Estudiante de Medicina, paso a 6to ano; su internado inicia el 4 de enero de 2027 partiendo por Medicina Interna. Lider de adoracion en su iglesia local IFDP (Iglesia Familias de Paz) y director de la Escuela de Discipulado IFDP. Le apasiona trabajar con Antigravity e IAs en proyectos digitales. Es disperso y desorganizado y usa Orquesta para enfocarse y ordenar su vida.',
    'owner,profile,christopher,medicina,ifdp,san-felipe'
),
(
    'knw_christopher_goals',
    'ORGANIZATIONAL',
    'Proyectos y Habitos Prioritarios de Christopher',
    'Proyectos a corto plazo: 1) Preparar internado de Medicina Interna (inicio 04/01/2027) siguiendo temario. 2) Desarrollar la nueva pagina web y aplicacion web de IFDP (Iglesia Familias de Paz). 3) Crear app web para trackear progreso de clases de piano de Mario Adolfo. 4) Mejorar higiene del sueno, alimentacion, ejercicio fisico y habitos de estudio. Tarea recurrente clave: enviar lista de alabanzas para los cultos de cada domingo en IFDP.',
    'goals,projects,habits,internado,ifdp,piano'
),
(
    'knw_christopher_finances',
    'ORGANIZATIONAL',
    'Resumen Financiero de Christopher (CLP)',
    'Deudas actuales (Total 70.000 CLP): 20.000 CLP con Vicente Fenwick, 38.000 CLP con IFDP MA, 12.000 CLP con Railway. Ingreso semanal actual: 20.000 CLP/semana por clase de piano a Mario Adolfo (~80.000 CLP/mes).',
    'finances,debts,income,clp'
);

-- Seed Christopher's real active projects
INSERT OR IGNORE INTO projects (id, name, objective, context_summary, status, priority, owner_agent_id, data_sensitivity) VALUES
(
    'prj_internado_mi',
    'Internado Medicina Interna (04 Ene 2027)',
    'Preparar de forma estructurada el inicio del internado de Medicina Interna el 4 de enero de 2027 siguiendo el temario oficial con sesiones diarias manejables.',
    'Inicio: 4 de enero de 2027. Especialidad inicial: Medicina Interna (6to ano Medicina).',
    'ACTIVE', 10, 'ceo', 'INTERNAL'
),
(
    'prj_ifdp_web',
    'Pagina Web y App Web IFDP',
    'Disenar y desarrollar la nueva pagina web institucional y aplicacion web para Iglesia Familias de Paz (IFDP), incluyendo soporte para adoracion y escuela de discipulado.',
    'Iglesia local de Christopher (IFDP - Ministerios Ebenezer). Lider de adoracion y director de escuela de discipulado.',
    'ACTIVE', 9, 'software_factory', 'PUBLIC'
),
(
    'prj_piano_mario',
    'App Progreso de Piano — Mario Adolfo',
    'Construir una aplicacion web sencilla para registrar repertorio, ejercicios, avances semanales y asistencia de las clases de piano de Mario Adolfo.',
    'Ingreso semanal: 20.000 CLP por clase semanal con Mario Adolfo.',
    'ACTIVE', 7, 'software_factory', 'INTERNAL'
),
(
    'prj_habitos_salud',
    'Habitos y Salud Integral',
    'Establecer rutinas sostenibles y anti-dispersion para mejorar higiene del sueno, alimentacion, ejercicio fisico y habitos de estudio antes y durante el internado.',
    'Enfoque gradual con micro-habitos medibles.',
    'ACTIVE', 9, 'ceo', 'INTERNAL'
);

-- Seed recurring Sunday worship list reminder (fires every Saturday 20:00 UTC = 17:00 Chile)
INSERT OR IGNORE INTO schedules (id, name, cron_expression, project_id, target_agent_id, task_template_json, enabled, next_run_at) VALUES
(
    'sch_alabanzas_domingo',
    'Recordatorio Semanal: Enviar lista de alabanzas IFDP',
    '0 20 * * 6',
    'prj_ifdp_web',
    'ceo',
    '{"title":"Enviar lista de alabanzas para el domingo (IFDP)","description":"Preparar y enviar al equipo de adoracion la lista de alabanzas y tonalidades para el culto del domingo.","verifiable_goal":"Lista de alabanzas enviada al equipo de IFDP.","priority":9,"complexity":"LOW"}',
    1,
    '2026-12-26T20:00:00.000Z'
);

-- Seed Christopher's initial personal finances (CLP)
INSERT OR IGNORE INTO personal_finances (id, entry_type, title, counterparty, amount_clp, recurrence, status, notes) VALUES
('fin_debt_vicente', 'DEBT', 'Deuda con Vicente Fenwick', 'Vicente Fenwick', 20000, 'ONCE', 'ACTIVE', 'Deuda personal pendiente'),
('fin_debt_ifdp_ma', 'DEBT', 'Deuda con IFDP MA', 'IFDP MA', 38000, 'ONCE', 'ACTIVE', 'Pendiente IFDP MA'),
('fin_debt_railway', 'DEBT', 'Deuda Railway', 'Railway', 12000, 'ONCE', 'ACTIVE', 'Servicio cloud Railway'),
('fin_inc_piano_mario', 'INCOME', 'Clase semanal de piano', 'Mario Adolfo', 20000, 'WEEKLY', 'ACTIVE', 'Ingreso recurrente semanal');

-- Seed initial focused personal tasks for Christopher
INSERT OR IGNORE INTO personal_tasks (id, title, notes, micro_step, bucket, priority, source, status) VALUES
('ptk_alabanzas_1', 'Enviar lista de alabanzas para este domingo (IFDP)', 'Evento recurrente de cada domingo', 'Abre Notas y escribe 3 canciones base para el culto en 3 minutos', 'TODAY_FOCUS', 9, 'AGENT', 'OPEN'),
('ptk_temario_mi', 'Adjuntar temario de Medicina Interna a Orquesta', 'Para armar el plan de estudio antes del 4 de enero 2027', 'Busca el archivo PDF del temario en tu computador o correo UV', 'TODAY_FOCUS', 10, 'AGENT', 'OPEN');
