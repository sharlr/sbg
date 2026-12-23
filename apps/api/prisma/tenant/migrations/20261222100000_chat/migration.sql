-- Internal team chat: 1:1 direct messages between tenant users (identity = global user id).

CREATE TABLE "chat_threads" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "dm_key" VARCHAR(80),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "chat_threads_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "chat_threads_dm_key_key" ON "chat_threads" ("dm_key");

CREATE TABLE "chat_members" (
  "thread_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "last_read_at" TIMESTAMPTZ(6),
  CONSTRAINT "chat_members_pkey" PRIMARY KEY ("thread_id", "user_id"),
  CONSTRAINT "chat_members_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "chat_threads" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "chat_members_user_id_idx" ON "chat_members" ("user_id");

CREATE TABLE "chat_messages" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "thread_id" UUID NOT NULL,
  "sender_id" UUID NOT NULL,
  "body" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "chat_messages_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "chat_threads" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "chat_messages_thread_id_created_at_idx" ON "chat_messages" ("thread_id", "created_at");
