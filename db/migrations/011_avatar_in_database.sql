-- CineHub v1.3 | 011 | Avatar kept in the database (UC03)
-- Avatars used to be files on the disk of the machine running the API (users.avatar_path), so they
-- were lost on redeploy and missing on any other machine sharing the database. The image bytes now
-- live in users, next to the account, and are served to everyone by GET /api/v1/profile/avatar/:userId.
-- avatar_version changes on every upload and is used by the client as a cache buster.
-- avatar_path is no longer written or read; it is kept only so that this migration is additive.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS avatar_data    BYTEA,
  ADD COLUMN IF NOT EXISTS avatar_mime    TEXT
    CHECK (avatar_mime IN ('image/jpeg', 'image/png', 'image/webp')),
  ADD COLUMN IF NOT EXISTS avatar_version TEXT;

ALTER TABLE users
  ADD CONSTRAINT ck_users_avatar_complete CHECK (
    (avatar_data IS NULL AND avatar_mime IS NULL AND avatar_version IS NULL)
    OR (avatar_data IS NOT NULL AND avatar_mime IS NOT NULL AND avatar_version IS NOT NULL)
  );
