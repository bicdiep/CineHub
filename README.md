# CineHub

> **Language:** English | [Tiếng Việt](README_VN.md)

A responsive web system for cinema management and online ticket booking with integrated Generative AI features.

> Course project for **Introduction to Software Engineering** (CQ2024/4), University of Science, VNU-HCM (HCMUS).

## Overview

CineHub supports end-to-end cinema workflows, from film submission and showtime scheduling to online ticket booking.

- **Customer:** browse showtimes, select seats, complete simulated payment, and receive QR e-tickets.
- **Film Distributor:** register an account, submit film documents, request showtime slots, and view film revenue.
- **Administrator (Cinema Management):** review approval requests, configure screening rooms, schedule showtimes with automatic room-conflict checking, and view sales statistics.

## Key Features

- Role-based access control (**F1 Accounts and Permissions** — `UC01 Register Account`, `UC02 Log In`, `UC03 Manage Profile`, `UC24 Log Out`): **Customer**, **Film Distributor**, and **Administrator**.
- Browse, search, and filter movies (**F2 Movie Lookup and Showtimes** — `UC04 Browse Movies`, `UC05 Search & Filter Movies`, `UC06 View Movie Details & Showtimes`).
- Showtime scheduling with automatic room-conflict checking (**F6 Cinema Management** — `UC20 Schedule Showtimes with Conflict Check`, `UC26 Edit or Cancel Showtime`, `UC27 Check Room Conflict`). End time equals start time plus movie running time plus cleaning time (default 15 minutes).
- Temporary 10-minute seat holding with automatic expiry release so a seat is never double-sold (**F3 Online Ticket Booking** — `UC07 Select Seats & Hold 10 min`).
- Simulated payment and QR e-tickets (**F3 Online Ticket Booking** — `UC08 Pay & Issue QR E-Ticket`).
- Booking history and whole-booking ticket cancellation (**F4 Ticket Management** — `UC09 View Booking History`, `UC10 Cancel Ticket`).
- Film revenue screens for **Film Distributors** (**F5 Distributor Portal** — `UC11–UC14`) and sales statistics / sold-ticket lookup for **Administrators** (**F6 Cinema Management** — `UC15–UC19`, `UC21`, `UC25`).
- Generative AI features (**F7 AI Assistant** — `UC22 View AI Spoiler-free Summary`, `UC23 View AI Personalized Suggestions`). Core booking flows remain usable when the AI service is unavailable.

## Technology Stack

| Component                        | Technology                                                        |
| :------------------------------- | :---------------------------------------------------------------- |
| Front-end                        | React 19 + TypeScript + Vite                                      |
| Back-end                         | Node.js 24 LTS + Express 5 + TypeScript                           |
| Database                         | PostgreSQL (Supabase) + node-postgres + SQL migrations            |
| AI Service                       | Google Gemini API (called server-side via the AIProvider adapter) |
| Project Management               | JIRA                                                              |
| Source Control and Collaboration | Git and GitHub                                                    |

## Getting Started

```bash
# 1. Clone the repository
git clone https://github.com/bicdiep/CineHub.git
cd CineHub

# 2. Create the local environment file from the template
cp .env.example .env

# 3. Create your own Supabase project, then set DATABASE_URL, SUPABASE_URL and
#    SUPABASE_SERVICE_ROLE_KEY in .env (see docs/supabase-setup.md)

# 4. Install dependencies using the locked versions
npm ci

# 5. Start the back-end in one terminal
npm run dev:api

# 6. Start the front-end in another terminal
npm run dev:web
```

Open `http://localhost:5173`. The front-end proxies `/api` requests to the back-end at `http://localhost:3000`.

### Database

Each team member runs the app against **their own Supabase project**; no database is shared. The same project holds the PostgreSQL database and the Storage buckets for avatars and posters. More detail is in [docs/supabase-setup.md](docs/supabase-setup.md).

#### Set up your Supabase database

1. **Create a project.** On [supabase.com](https://supabase.com) choose **New project**, set a **Database password** and keep it, and pick the nearest region. The Free plan is enough.
2. **Copy the connection string.** Click **Connect**, choose **Session pooler**, copy the string, put your database password in place of `[YOUR-PASSWORD]`, and add `?uselibpqcompat=true&sslmode=require` at the end. URL-encode special characters in the password (`@` → `%40`, `#` → `%23`, `/` → `%2F`).
3. **Create the tables.** In **SQL Editor**, paste all of `db/migrations/schema.sql` and click **Run**. Then turn on Row Level Security for every table, so the Data API cannot read them:

   ```sql
   DO $$ DECLARE t text; BEGIN
     FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
       EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
     END LOOP; END $$;
   ```

4. **Create the buckets.** In **Storage**, create `avatars` (not public) and `posters` (public).
5. **Copy the keys.** In **Project Settings → API Keys → Legacy API Keys**, copy the **service_role** key. The Project URL is `https://<project-id>.supabase.co`; the project ID is in **Project Settings → General**.
6. **Fill in `.env`:**

   ```dotenv
   DATABASE_URL=<connection string from step 2>
   SUPABASE_URL=https://<project-id>.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=<service_role key>
   CINEHUB_ALLOW_DEMO_SEED=1
   CINEHUB_DEMO_PASSWORD=<password for every seeded account, 8 characters or more>
   ```

7. **Load the data.** At the repository root:

   ```bash
   npm ci
   node --env-file=.env database/seeds/demo.mjs --admin-only   # only the admin account
   npm run seed:build2                                       # full Build-2: 25 films, 3 rooms
   ```

   Build-2 includes all 25 posters in Git; seeding does not need Storage keys or image downloads. Running it again creates no duplicates. The base 12-film demo is still available without `--build-2`.

8. **Run the app** with `npm run dev:api` and `npm run dev:web`, and sign in as `admin@scrum84.example.test`, `customer-a@scrum84.example.test` or `distributor@scrum84.example.test` with `CINEHUB_DEMO_PASSWORD`. The other seeded accounts are listed in [database/seeds/README.md](database/seeds/README.md).

To start again from an empty database, run `DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO postgres, anon, authenticated, service_role;` in the SQL Editor, then repeat steps 3 and 7. Common errors and their fixes are in [docs/supabase-setup.md](docs/supabase-setup.md).

Keep the `service_role` key in `.env` only: it bypasses Row Level Security, so never commit it, share it, or put it in a `VITE_` variable.

To work offline against a local database, run `docker compose up -d db`, set `DATABASE_URL=postgres://cinehub:cinehub_dev@localhost:5432/cinehub` in `.env`, and apply `db/migrations/schema.sql` (see [db/migrations/README.md](db/migrations/README.md)). Integration tests always use a separate `TEST_DATABASE_URL`; never point it at the database in `DATABASE_URL`, because the tests truncate its tables.

To run the full local containerized stack with Nginx, execute `docker compose up` and open `http://localhost:8080`.

## Project Structure

```text
.
├── .github/                 # GitHub templates and repository workflows
├── backend/                 # Express API and domain business services
│   └── src/
│       ├── config/          # Validated runtime configuration
│       ├── database/        # PostgreSQL connection pool
│       └── modules/         # Domain modules: accounts-permissions, movie-catalog, booking-ticketing,
│                            # distributor-admin, scheduling, ai-assistant, health
├── docs/                    # Project documentation and exported deliverables
├── frontend/                # React SPA application
│   └── src/
│       ├── app/             # Application entry point and top-level layout
│       ├── features/        # User-facing features: auth, catalog, booking, distributor, admin, ai
│       └── shared/          # Shared UI components, API client, types, and utilities
├── database/seeds/          # Demo seed data (SCRUM-84)
├── db/migrations/           # Ordered PostgreSQL schema migrations
├── infra/nginx/             # Reverse-proxy configuration for the local environment
├── .env.example             # Environment variable template (contains no secrets)
├── compose.yaml             # (Optional) Local PostgreSQL, API, web, and Nginx containers
├── eslint.config.js         # Shared ESLint rules
├── package.json             # Root npm workspaces and shared scripts
└── tsconfig.base.json       # Shared strict TypeScript configuration
```

React source code lives in `frontend/`; API routes and business logic live in `backend/`. SQL schema changes go in `db/migrations/`, while local proxy and container configurations live in `infra/` and `compose.yaml`.

## Quality Checks

- `npm run lint` - check JavaScript and TypeScript coding conventions
- `npm run format:check` - verify code formatting
- `npm run typecheck` - run TypeScript type checking across both workspaces
- `npm run format` - auto-format files

> Never commit `.env` or any secrets to the repository. Keep only the `.env.example` template in Git, and store real credentials locally or in an approved secret manager.

## Project Schedule and Milestones

The project spans five sprints (05/10/2026 – 12/12/2026), aligned with the course phases: Inception = Sprint 1, Elaboration = Sprint 2–3, and Construction = Sprint 4–5 (SDP v1.3).

| Phase        | Sprint   | Dates         | Milestone (Git tag)    |
| ------------ | -------- | ------------- | ---------------------- |
| Inception    | Sprint 1 | 05/10 – 18/10 | –                      |
| Elaboration  | Sprint 2 | 19/10 – 01/11 | –                      |
| Elaboration  | Sprint 3 | 02/11 – 13/11 | `elaboration-baseline` |
| Construction | Sprint 4 | 14/11 – 27/11 | `pa4-demo`, `build-1`  |
| Construction | Sprint 5 | 28/11 – 12/12 | `build-2`              |

Milestone tags mark project-wide snapshots:

- `elaboration-baseline`: approved architecture and project baseline at the end of Sprint 3.
- `pa4-demo`: PA4 demonstration build snapshot (SDP v1.3 Section 4.2.3) before Build 1 bug fixes.
- `build-1`: Build 1 beta release and end-to-end demonstration at the end of Sprint 4.
- `build-2`: Build 2 final release at the end of Sprint 5.

Tags are annotated Git tags. Any team member may prepare a tag, but it must be reviewed by the Configuration and Build Manager, and only the Configuration and Build Manager may push tags. Under the normal workflow, each tag points to an integrated, buildable commit on `main`. Detailed milestone scope, tagging procedures, and approved exceptions are documented in [CONTRIBUTING.md](CONTRIBUTING.md). A tag represents a snapshot of the entire project at a milestone, not a separate branch for one feature or team member.

## Project Management and Documentation

- **JIRA** tracks the product backlog, tasks, bugs, and change requests. Problems and change requests are filed as JIRA issues, reviewed in the weekly team meeting, and recorded with one of the SDP dispositions: **Approved**, **Rejected**, or **Deferred**.
- Project documents are maintained in the shared team folder and exported to this repository at each submission so source code and related documents are reviewed together.
- Documents follow the naming convention `CineHub-<Type>-v<major>.<minor>` (for example, `CineHub-SDP-v1.3`). Every document update must be recorded in its **Revision History**.
- The remote Git repository and shared team folder serve as project backups, and each member keeps a local Git clone. Milestone tags and submitted documents must not be deleted before the end of the course.

## Contributing

Please read [CONTRIBUTING.md](CONTRIBUTING.md) before making changes. It documents:

- GitHub Flow, branch naming conventions, and branch lifecycle.
- Commit message conventions and Pull Request requirements.
- Code review, approval, and merge responsibilities.
- JIRA issue handling and document management rules.
- Milestone tags, baselines, backup, and retention rules.

The `main` branch is protected and must always remain buildable. All changes enter `main` through a Pull Request linked to a JIRA issue and reviewed by at least one other team member. Once approved and all required checks pass, the PR can be merged by any other team member.

## Team Members

| Member               | Student ID | Role                                                      |
| -------------------- | ---------- | --------------------------------------------------------- |
| Nguyen Thanh Ha Uyen | 24120243   | Team Lead / Project Manager; Developer                    |
| Duong Thi Bich Diep  | 24120247   | Configuration and Build Manager; Developer                |
| Ngo Thanh Khang      | 24120066   | Requirements Analyst / Documentation Manager; Developer   |
| Doan Ham Triem       | 24120473   | Test Team Leader; Developer                               |
| Nguyen Quoc Dat      | 24120282   | Architecture and AI Integration Technical Lead; Developer |

All team members participate in development throughout the project.

## License

This project is for educational purposes. `<Add license if needed>`
