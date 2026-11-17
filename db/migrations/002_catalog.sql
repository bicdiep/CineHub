-- CineHub v1.3 | 002 | Catalogue and Distributor Portal (UC04-UC06, UC11-UC13, UC16)
CREATE TABLE genres (
  id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE movies (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  distributor_id   BIGINT NOT NULL REFERENCES users(id),
  title            TEXT NOT NULL,
  synopsis         TEXT NOT NULL,
  duration_min     INTEGER NOT NULL CHECK (duration_min > 0),
  release_date     DATE NOT NULL,
  poster_path      TEXT,                        -- JPG or PNG up to 5 MB, on the server
  trailer_url      TEXT,                        -- a link, never an uploaded file
  status           TEXT NOT NULL DEFAULT 'DRAFT'
                   CHECK (status IN ('DRAFT','PENDING','APPROVED','REJECTED')),
  rejection_reason TEXT,
  reviewed_by      BIGINT REFERENCES users(id),
  reviewed_at      TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (distributor_id, title, release_date),
  CHECK (status <> 'REJECTED' OR rejection_reason IS NOT NULL)
);
CREATE INDEX ix_movies_status      ON movies (status);
CREATE INDEX ix_movies_distributor ON movies (distributor_id);

CREATE TABLE movie_genres (
  movie_id BIGINT REFERENCES movies(id) ON DELETE CASCADE,
  genre_id BIGINT REFERENCES genres(id),
  PRIMARY KEY (movie_id, genre_id)
);

CREATE TABLE user_genre_preferences (           -- UC03, UC23
  user_id  BIGINT REFERENCES users(id) ON DELETE CASCADE,
  genre_id BIGINT REFERENCES genres(id),
  PRIMARY KEY (user_id, genre_id)
);
