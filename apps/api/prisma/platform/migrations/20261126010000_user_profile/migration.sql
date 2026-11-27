-- User profile: display name and avatar shown in the top bar.
ALTER TABLE "users"
  ADD COLUMN "display_name" VARCHAR(120),
  ADD COLUMN "avatar_data" TEXT;
