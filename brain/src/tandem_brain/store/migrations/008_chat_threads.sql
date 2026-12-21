-- Persistent chat threads per agent (Phase 7 M30 · T30.1).
-- Additive only: adds `chat_thread` entity and nullable `thread_id` on `message` so older rows stay valid.

CREATE TABLE "chat_thread" (
  "id" TEXT PRIMARY KEY,
  "agent" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "created_at" TEXT NOT NULL,
  "updated_at" TEXT NOT NULL,
  "archived" INTEGER NOT NULL DEFAULT 0,
  "folder" TEXT,
  "worktree_branch" TEXT
);

ALTER TABLE "message" ADD COLUMN "thread_id" TEXT;

INSERT INTO store_column ("entity", "name", "kind", "required", "pos") VALUES
  ('chat_thread', 'id', 'text', 1, 0),
  ('chat_thread', 'agent', 'text', 1, 1),
  ('chat_thread', 'title', 'text', 1, 2),
  ('chat_thread', 'created_at', 'text', 1, 3),
  ('chat_thread', 'updated_at', 'text', 1, 4),
  ('chat_thread', 'archived', 'bool', 0, 5),
  ('chat_thread', 'folder', 'text', 0, 6),
  ('chat_thread', 'worktree_branch', 'text', 0, 7),
  ('message', 'thread_id', 'text', 0, 8);
