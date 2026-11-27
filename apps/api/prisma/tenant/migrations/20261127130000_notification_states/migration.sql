-- Per-user state of bell items: seen (no longer counted as unread) and snoozed (hidden until a time).
CREATE TABLE notification_states (
  user_id UUID NOT NULL,
  item_key VARCHAR(120) NOT NULL, -- "<TYPE>:<id>"
  seen_at TIMESTAMPTZ(6),
  snoozed_until TIMESTAMPTZ(6),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, item_key)
);
