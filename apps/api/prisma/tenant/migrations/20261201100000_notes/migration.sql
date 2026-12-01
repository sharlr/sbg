-- Standalone notes: public (everyone) or private (author only).
CREATE TABLE notes (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  body       TEXT NOT NULL,
  is_private BOOLEAN NOT NULL DEFAULT FALSE,
  author_id  UUID NOT NULL,          -- global user id of the author
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ(6)
);
CREATE INDEX notes_author_idx ON notes (author_id);
