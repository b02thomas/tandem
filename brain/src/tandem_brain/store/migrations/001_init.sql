-- 001 · the first Store schema (T5.1). One STRICT table per entity the workspace UI reads, with the columns and kinds
-- of the fake adapter's rows (ui/adapters/fake-data.js); arrays and objects are JSON text, booleans 0/1. A key every
-- sample row has (never null) is NOT NULL. store_column lists every column's kind; the Store validates and decodes
-- with it. Later changes are new migrations, never edits to this file.

CREATE TABLE store_column (
  "entity" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('text', 'int', 'real', 'bool', 'json')),
  "required" INTEGER NOT NULL CHECK ("required" IN (0, 1)),
  "pos" INTEGER NOT NULL,
  PRIMARY KEY ("entity", "name")
) STRICT;

CREATE TABLE setting (
  "key" TEXT PRIMARY KEY NOT NULL,
  "value" TEXT NOT NULL CHECK (json_valid("value"))
) STRICT;

-- Full-text search over every text column of every row; the Store keeps it in step on each apply.
CREATE VIRTUAL TABLE search USING fts5(entity UNINDEXED, id UNINDEXED, text, tokenize = 'unicode61 remove_diacritics 2');

CREATE TABLE "agent" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "name" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "av" TEXT NOT NULL,
  "pinned" INTEGER CHECK ("pinned" IN (0, 1)),
  "scopes" TEXT NOT NULL CHECK (json_valid("scopes")),
  "sandbox" TEXT NOT NULL,
  "color" TEXT,
  "unread" INTEGER
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('agent', 'id', 'text', 1, 0),
  ('agent', 'name', 'text', 1, 1),
  ('agent', 'role', 'text', 1, 2),
  ('agent', 'model', 'text', 1, 3),
  ('agent', 'av', 'text', 1, 4),
  ('agent', 'pinned', 'bool', 0, 5),
  ('agent', 'scopes', 'json', 1, 6),
  ('agent', 'sandbox', 'text', 1, 7),
  ('agent', 'color', 'text', 0, 8),
  ('agent', 'unread', 'int', 0, 9);

CREATE TABLE "run" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "name" TEXT NOT NULL,
  "agent" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "pct" INTEGER NOT NULL,
  "note" TEXT NOT NULL,
  "sandbox" TEXT NOT NULL
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('run', 'id', 'text', 1, 0),
  ('run', 'name', 'text', 1, 1),
  ('run', 'agent', 'text', 1, 2),
  ('run', 'status', 'text', 1, 3),
  ('run', 'pct', 'int', 1, 4),
  ('run', 'note', 'text', 1, 5),
  ('run', 'sandbox', 'text', 1, 6);

CREATE TABLE "notification" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "kind" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "time" TEXT NOT NULL,
  "go" TEXT NOT NULL,
  "thread" TEXT,
  "read" INTEGER CHECK ("read" IN (0, 1))
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('notification', 'id', 'text', 1, 0),
  ('notification', 'kind', 'text', 1, 1),
  ('notification', 'title', 'text', 1, 2),
  ('notification', 'body', 'text', 1, 3),
  ('notification', 'time', 'text', 1, 4),
  ('notification', 'go', 'text', 1, 5),
  ('notification', 'thread', 'text', 0, 6),
  ('notification', 'read', 'bool', 0, 7);

CREATE TABLE "triage_rule" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "kw" TEXT NOT NULL,
  "where" TEXT NOT NULL,
  "w" INTEGER NOT NULL,
  "route" TEXT NOT NULL
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('triage_rule', 'id', 'text', 1, 0),
  ('triage_rule', 'kw', 'text', 1, 1),
  ('triage_rule', 'where', 'text', 1, 2),
  ('triage_rule', 'w', 'int', 1, 3),
  ('triage_rule', 'route', 'text', 1, 4);

CREATE TABLE "thread" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "unread" INTEGER NOT NULL CHECK ("unread" IN (0, 1)),
  "src" TEXT NOT NULL,
  "acct" TEXT,
  "from" TEXT NOT NULL,
  "time" TEXT NOT NULL,
  "subj" TEXT NOT NULL,
  "snip" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "why" TEXT NOT NULL CHECK (json_valid("why")),
  "route" TEXT,
  "skill" TEXT,
  "cites" TEXT CHECK (json_valid("cites")),
  "draft" TEXT,
  "score" INTEGER NOT NULL,
  "cal" TEXT,
  "attach" TEXT,
  "fin" TEXT
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('thread', 'id', 'text', 1, 0),
  ('thread', 'unread', 'bool', 1, 1),
  ('thread', 'src', 'text', 1, 2),
  ('thread', 'acct', 'text', 0, 3),
  ('thread', 'from', 'text', 1, 4),
  ('thread', 'time', 'text', 1, 5),
  ('thread', 'subj', 'text', 1, 6),
  ('thread', 'snip', 'text', 1, 7),
  ('thread', 'body', 'text', 1, 8),
  ('thread', 'why', 'json', 1, 9),
  ('thread', 'route', 'text', 0, 10),
  ('thread', 'skill', 'text', 0, 11),
  ('thread', 'cites', 'json', 0, 12),
  ('thread', 'draft', 'text', 0, 13),
  ('thread', 'score', 'int', 1, 14),
  ('thread', 'cal', 'text', 0, 15),
  ('thread', 'attach', 'text', 0, 16),
  ('thread', 'fin', 'text', 0, 17);

CREATE TABLE "message" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "agent" TEXT NOT NULL,
  "day" TEXT,
  "who" TEXT,
  "t" TEXT,
  "text" TEXT,
  "steps" TEXT CHECK (json_valid("steps")),
  "card" TEXT CHECK (json_valid("card"))
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('message', 'id', 'text', 1, 0),
  ('message', 'agent', 'text', 1, 1),
  ('message', 'day', 'text', 0, 2),
  ('message', 'who', 'text', 0, 3),
  ('message', 't', 'text', 0, 4),
  ('message', 'text', 'text', 0, 5),
  ('message', 'steps', 'json', 0, 6),
  ('message', 'card', 'json', 0, 7);

CREATE TABLE "event" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "att" INTEGER NOT NULL,
  "src" TEXT NOT NULL,
  "hopTo" TEXT NOT NULL CHECK (json_valid("hopTo")),
  "wk" INTEGER NOT NULL,
  "rep" INTEGER CHECK ("rep" IN (0, 1)),
  "day" INTEGER NOT NULL,
  "start" REAL NOT NULL,
  "dur" REAL NOT NULL,
  "title" TEXT NOT NULL,
  "cat" TEXT NOT NULL,
  "loc" TEXT,
  "hopIn" TEXT CHECK (json_valid("hopIn")),
  "prep" TEXT CHECK (json_valid("prep")),
  "guard" TEXT
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('event', 'id', 'text', 1, 0),
  ('event', 'att', 'int', 1, 1),
  ('event', 'src', 'text', 1, 2),
  ('event', 'hopTo', 'json', 1, 3),
  ('event', 'wk', 'int', 1, 4),
  ('event', 'rep', 'bool', 0, 5),
  ('event', 'day', 'int', 1, 6),
  ('event', 'start', 'real', 1, 7),
  ('event', 'dur', 'real', 1, 8),
  ('event', 'title', 'text', 1, 9),
  ('event', 'cat', 'text', 1, 10),
  ('event', 'loc', 'text', 0, 11),
  ('event', 'hopIn', 'json', 0, 12),
  ('event', 'prep', 'json', 0, 13),
  ('event', 'guard', 'text', 0, 14);

CREATE TABLE "workout" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "done" INTEGER NOT NULL CHECK ("done" IN (0, 1)),
  "day" INTEGER NOT NULL,
  "sport" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "dur" INTEGER NOT NULL,
  "ex" TEXT CHECK (json_valid("ex")),
  "km" REAL,
  "hr" INTEGER,
  "zone" INTEGER,
  "rpe" INTEGER
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('workout', 'id', 'text', 1, 0),
  ('workout', 'done', 'bool', 1, 1),
  ('workout', 'day', 'int', 1, 2),
  ('workout', 'sport', 'text', 1, 3),
  ('workout', 'title', 'text', 1, 4),
  ('workout', 'dur', 'int', 1, 5),
  ('workout', 'ex', 'json', 0, 6),
  ('workout', 'km', 'real', 0, 7),
  ('workout', 'hr', 'int', 0, 8),
  ('workout', 'zone', 'int', 0, 9),
  ('workout', 'rpe', 'int', 0, 10);

CREATE TABLE "fitness_goals" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "sessions" INTEGER NOT NULL,
  "km" INTEGER NOT NULL,
  "vol" INTEGER NOT NULL,
  "min" INTEGER NOT NULL,
  "protein" INTEGER NOT NULL
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('fitness_goals', 'id', 'text', 1, 0),
  ('fitness_goals', 'sessions', 'int', 1, 1),
  ('fitness_goals', 'km', 'int', 1, 2),
  ('fitness_goals', 'vol', 'int', 1, 3),
  ('fitness_goals', 'min', 'int', 1, 4),
  ('fitness_goals', 'protein', 'int', 1, 5);

CREATE TABLE "fitness_profile" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "sex" TEXT NOT NULL,
  "age" INTEGER NOT NULL,
  "h" INTEGER NOT NULL,
  "act" REAL NOT NULL,
  "goal" TEXT NOT NULL
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('fitness_profile', 'id', 'text', 1, 0),
  ('fitness_profile', 'sex', 'text', 1, 1),
  ('fitness_profile', 'age', 'int', 1, 2),
  ('fitness_profile', 'h', 'int', 1, 3),
  ('fitness_profile', 'act', 'real', 1, 4),
  ('fitness_profile', 'goal', 'text', 1, 5);

CREATE TABLE "meal_item" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "meal" TEXT NOT NULL,
  "food" TEXT NOT NULL,
  "g" INTEGER NOT NULL
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('meal_item', 'id', 'text', 1, 0),
  ('meal_item', 'meal', 'text', 1, 1),
  ('meal_item', 'food', 'text', 1, 2),
  ('meal_item', 'g', 'int', 1, 3);

CREATE TABLE "workout_template" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "name" TEXT NOT NULL,
  "d" TEXT NOT NULL,
  "used" TEXT NOT NULL
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('workout_template', 'id', 'text', 1, 0),
  ('workout_template', 'name', 'text', 1, 1),
  ('workout_template', 'd', 'text', 1, 2),
  ('workout_template', 'used', 'text', 1, 3);

CREATE TABLE "food" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "name" TEXT NOT NULL,
  "kcal" INTEGER NOT NULL,
  "p" REAL NOT NULL,
  "c" REAL NOT NULL,
  "f" REAL NOT NULL
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('food', 'id', 'text', 1, 0),
  ('food', 'name', 'text', 1, 1),
  ('food', 'kcal', 'int', 1, 2),
  ('food', 'p', 'real', 1, 3),
  ('food', 'c', 'real', 1, 4),
  ('food', 'f', 'real', 1, 5);

CREATE TABLE "health" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "watch" INTEGER NOT NULL CHECK ("watch" IN (0, 1)),
  "sleep7" TEXT NOT NULL CHECK (json_valid("sleep7")),
  "sleepDays" TEXT NOT NULL CHECK (json_valid("sleepDays")),
  "stages" TEXT NOT NULL CHECK (json_valid("stages")),
  "bed7" TEXT NOT NULL CHECK (json_valid("bed7")),
  "weight" TEXT NOT NULL CHECK (json_valid("weight")),
  "water" INTEGER NOT NULL,
  "waterGoal" INTEGER NOT NULL,
  "steps" INTEGER NOT NULL,
  "mood" INTEGER NOT NULL
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('health', 'id', 'text', 1, 0),
  ('health', 'watch', 'bool', 1, 1),
  ('health', 'sleep7', 'json', 1, 2),
  ('health', 'sleepDays', 'json', 1, 3),
  ('health', 'stages', 'json', 1, 4),
  ('health', 'bed7', 'json', 1, 5),
  ('health', 'weight', 'json', 1, 6),
  ('health', 'water', 'int', 1, 7),
  ('health', 'waterGoal', 'int', 1, 8),
  ('health', 'steps', 'int', 1, 9),
  ('health', 'mood', 'int', 1, 10);

CREATE TABLE "supplement" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "name" TEXT NOT NULL,
  "on" INTEGER NOT NULL CHECK ("on" IN (0, 1))
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('supplement', 'id', 'text', 1, 0),
  ('supplement', 'name', 'text', 1, 1),
  ('supplement', 'on', 'bool', 1, 2);

CREATE TABLE "guardrail" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "n" TEXT NOT NULL,
  "c" TEXT NOT NULL,
  "a" TEXT NOT NULL,
  "on" INTEGER NOT NULL CHECK ("on" IN (0, 1))
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('guardrail', 'id', 'text', 1, 0),
  ('guardrail', 'n', 'text', 1, 1),
  ('guardrail', 'c', 'text', 1, 2),
  ('guardrail', 'a', 'text', 1, 3),
  ('guardrail', 'on', 'bool', 1, 4);

CREATE TABLE "invoice" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "vendor" TEXT NOT NULL,
  "src" TEXT NOT NULL,
  "amt" REAL NOT NULL,
  "date" TEXT NOT NULL,
  "due" TEXT NOT NULL,
  "cat" TEXT NOT NULL,
  "tax" INTEGER NOT NULL CHECK ("tax" IN (0, 1)),
  "status" TEXT NOT NULL,
  "thread" TEXT
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('invoice', 'id', 'text', 1, 0),
  ('invoice', 'vendor', 'text', 1, 1),
  ('invoice', 'src', 'text', 1, 2),
  ('invoice', 'amt', 'real', 1, 3),
  ('invoice', 'date', 'text', 1, 4),
  ('invoice', 'due', 'text', 1, 5),
  ('invoice', 'cat', 'text', 1, 6),
  ('invoice', 'tax', 'bool', 1, 7),
  ('invoice', 'status', 'text', 1, 8),
  ('invoice', 'thread', 'text', 0, 9);

CREATE TABLE "subscription" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "n" TEXT NOT NULL,
  "price" REAL NOT NULL,
  "cyc" TEXT NOT NULL,
  "next" TEXT NOT NULL
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('subscription', 'id', 'text', 1, 0),
  ('subscription', 'n', 'text', 1, 1),
  ('subscription', 'price', 'real', 1, 2),
  ('subscription', 'cyc', 'text', 1, 3),
  ('subscription', 'next', 'text', 1, 4);

CREATE TABLE "finance_month" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "m" TEXT NOT NULL,
  "income" INTEGER NOT NULL,
  "expense" INTEGER
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('finance_month', 'id', 'text', 1, 0),
  ('finance_month', 'm', 'text', 1, 1),
  ('finance_month', 'income', 'int', 1, 2),
  ('finance_month', 'expense', 'int', 0, 3);

CREATE TABLE "project" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "name" TEXT NOT NULL,
  "mono" TEXT NOT NULL,
  "kw" TEXT NOT NULL CHECK (json_valid("kw")),
  "agent" TEXT
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('project', 'id', 'text', 1, 0),
  ('project', 'name', 'text', 1, 1),
  ('project', 'mono', 'text', 1, 2),
  ('project', 'kw', 'json', 1, 3),
  ('project', 'agent', 'text', 0, 4);

CREATE TABLE "project_file" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "project" TEXT NOT NULL,
  "path" TEXT NOT NULL,
  "k" TEXT NOT NULL,
  "t" TEXT,
  "lock" INTEGER CHECK ("lock" IN (0, 1))
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('project_file', 'id', 'text', 1, 0),
  ('project_file', 'project', 'text', 1, 1),
  ('project_file', 'path', 'text', 1, 2),
  ('project_file', 'k', 'text', 1, 3),
  ('project_file', 't', 'text', 0, 4),
  ('project_file', 'lock', 'bool', 0, 5);

CREATE TABLE "recent_file" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "p" TEXT NOT NULL,
  "file" TEXT NOT NULL,
  "line" INTEGER NOT NULL,
  "label" TEXT NOT NULL,
  "why" TEXT NOT NULL,
  "t" TEXT NOT NULL
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('recent_file', 'id', 'text', 1, 0),
  ('recent_file', 'p', 'text', 1, 1),
  ('recent_file', 'file', 'text', 1, 2),
  ('recent_file', 'line', 'int', 1, 3),
  ('recent_file', 'label', 'text', 1, 4),
  ('recent_file', 'why', 'text', 1, 5),
  ('recent_file', 't', 'text', 1, 6);

CREATE TABLE "automation" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "n" TEXT NOT NULL,
  "tk" TEXT NOT NULL,
  "tl" TEXT NOT NULL,
  "act" TEXT NOT NULL,
  "ap" TEXT NOT NULL,
  "box" TEXT NOT NULL,
  "last" TEXT NOT NULL,
  "on" INTEGER NOT NULL CHECK ("on" IN (0, 1))
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('automation', 'id', 'text', 1, 0),
  ('automation', 'n', 'text', 1, 1),
  ('automation', 'tk', 'text', 1, 2),
  ('automation', 'tl', 'text', 1, 3),
  ('automation', 'act', 'text', 1, 4),
  ('automation', 'ap', 'text', 1, 5),
  ('automation', 'box', 'text', 1, 6),
  ('automation', 'last', 'text', 1, 7),
  ('automation', 'on', 'bool', 1, 8);

CREATE TABLE "automation_suggestion" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "title" TEXT NOT NULL,
  "why" TEXT NOT NULL,
  "ev" TEXT NOT NULL CHECK (json_valid("ev")),
  "tl" TEXT NOT NULL,
  "tk" TEXT NOT NULL,
  "act" TEXT NOT NULL
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('automation_suggestion', 'id', 'text', 1, 0),
  ('automation_suggestion', 'title', 'text', 1, 1),
  ('automation_suggestion', 'why', 'text', 1, 2),
  ('automation_suggestion', 'ev', 'json', 1, 3),
  ('automation_suggestion', 'tl', 'text', 1, 4),
  ('automation_suggestion', 'tk', 'text', 1, 5),
  ('automation_suggestion', 'act', 'text', 1, 6);

CREATE TABLE "automation_run" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "t" TEXT NOT NULL,
  "n" TEXT NOT NULL,
  "st" TEXT NOT NULL,
  "d" TEXT NOT NULL,
  "x" TEXT NOT NULL
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('automation_run', 'id', 'text', 1, 0),
  ('automation_run', 't', 'text', 1, 1),
  ('automation_run', 'n', 'text', 1, 2),
  ('automation_run', 'st', 'text', 1, 3),
  ('automation_run', 'd', 'text', 1, 4),
  ('automation_run', 'x', 'text', 1, 5);

CREATE TABLE "connection" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "access" TEXT NOT NULL,
  "accts" TEXT NOT NULL CHECK (json_valid("accts"))
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('connection', 'id', 'text', 1, 0),
  ('connection', 'access', 'text', 1, 1),
  ('connection', 'accts', 'json', 1, 2);

CREATE TABLE "card" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "src" TEXT NOT NULL,
  "acct" TEXT,
  "goal" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "thread" TEXT,
  "title" TEXT NOT NULL,
  "why" TEXT NOT NULL,
  "to" TEXT,
  "cites" TEXT CHECK (json_valid("cites")),
  "cta" TEXT NOT NULL,
  "tool" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "file" TEXT NOT NULL,
  "draft" TEXT,
  "change" TEXT CHECK (json_valid("change")),
  "invoice" TEXT,
  "fields" TEXT CHECK (json_valid("fields")),
  "suggestion" TEXT,
  "rule" TEXT CHECK (json_valid("rule"))
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('card', 'id', 'text', 1, 0),
  ('card', 'src', 'text', 1, 1),
  ('card', 'acct', 'text', 0, 2),
  ('card', 'goal', 'text', 1, 3),
  ('card', 'kind', 'text', 1, 4),
  ('card', 'thread', 'text', 0, 5),
  ('card', 'title', 'text', 1, 6),
  ('card', 'why', 'text', 1, 7),
  ('card', 'to', 'text', 0, 8),
  ('card', 'cites', 'json', 0, 9),
  ('card', 'cta', 'text', 1, 10),
  ('card', 'tool', 'text', 1, 11),
  ('card', 'status', 'text', 1, 12),
  ('card', 'file', 'text', 1, 13),
  ('card', 'draft', 'text', 0, 14),
  ('card', 'change', 'json', 0, 15),
  ('card', 'invoice', 'text', 0, 16),
  ('card', 'fields', 'json', 0, 17),
  ('card', 'suggestion', 'text', 0, 18),
  ('card', 'rule', 'json', 0, 19);

CREATE TABLE "outcome" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "card" TEXT NOT NULL,
  "decision" TEXT NOT NULL,
  "at" TEXT NOT NULL,
  "edits" TEXT CHECK (json_valid("edits")),
  "note" TEXT
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('outcome', 'id', 'text', 1, 0),
  ('outcome', 'card', 'text', 1, 1),
  ('outcome', 'decision', 'text', 1, 2),
  ('outcome', 'at', 'text', 1, 3),
  ('outcome', 'edits', 'json', 0, 4),
  ('outcome', 'note', 'text', 0, 5);

CREATE TABLE "memory_index" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "path" TEXT NOT NULL,
  "scope" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "updated" TEXT NOT NULL
) STRICT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('memory_index', 'id', 'text', 1, 0),
  ('memory_index', 'path', 'text', 1, 1),
  ('memory_index', 'scope', 'text', 1, 2),
  ('memory_index', 'text', 'text', 1, 3),
  ('memory_index', 'updated', 'text', 1, 4);
