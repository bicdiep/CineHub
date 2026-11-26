# CineHub database (v1.3, PostgreSQL 18)

- `migrations/001..009_*.sql` – ordered migrations (no BEGIN/COMMIT; let the migration tool wrap each file; `008` is reserved by AI usage tracking).
- `schema.sql` – all migrations in one transaction, for a clean database only.

Run on a clean database:

    docker run -d --name cinehub-pg -e POSTGRES_PASSWORD=dev -p 5432:5432 postgres:18
    createdb -h localhost -U postgres cinehub
    psql -h localhost -U postgres -d cinehub -v ON_ERROR_STOP=1 -f db/schema.sql
    # or: for f in db/migrations/*.sql; do psql ... -v ON_ERROR_STOP=1 -1 -f "$f"; done

007 is idempotent (ON CONFLICT DO NOTHING). The admin user is created by a separate script
that reads the password from configuration. IDs are BIGINT; node-postgres returns them as
strings, so the API must treat them as opaque strings.
