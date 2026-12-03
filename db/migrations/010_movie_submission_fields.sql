-- CineHub v1.3 | 010 | Movie Submission Fields & Title Uniqueness (UC11, SCRUM-116)
ALTER TABLE movies
  ADD COLUMN IF NOT EXISTS age_rating TEXT NOT NULL DEFAULT 'P'
  CHECK (age_rating IN ('P', 'T13', 'T16', 'T18'));

ALTER TABLE movies
  ALTER COLUMN release_date SET DEFAULT CURRENT_DATE;

CREATE UNIQUE INDEX IF NOT EXISTS ux_movies_distributor_title
  ON movies (distributor_id, lower(btrim(title)));
