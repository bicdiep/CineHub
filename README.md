# CineHub

> **Language:** English | [Tiếng Việt](README_VN.md)

A responsive web system for cinema management and online ticket booking with integrated Generative AI features.

> Course project for **Introduction to Software Engineering** (CQ2024/4), University of Science, VNU-HCM (HCMUS).

## Overview

CineHub supports end-to-end cinema workflows, from film submission and showtime scheduling to online ticket booking.

- **Customer:** browse showtimes, select seats, complete simulated payment, and receive QR e-tickets.
- **Film Distributor:** register an account, submit film documents, request showtime slots, and view film revenue.
- **Administrator (Cinema Manager):** review approval requests, configure screening rooms, schedule showtimes with automatic room-conflict checking, and view sales statistics.

## Key Features

- Role-based access control (**F1 Accounts and Permissions** — `UC01 Register Account`, `UC02 Log In`, `UC03 Manage Profile`, `UC24 Log Out`): **Customer**, **Film Distributor**, and **Administrator**.
- Browse, search, and filter movies (**F2 Movie Lookup and Showtimes** — `UC04 Browse Movies`, `UC05 Search & Filter Movies`, `UC06 View Movie Details & Showtimes`).
- Showtime scheduling with automatic room-conflict checking (**F6 Cinema Management** — `UC20 Schedule Showtime`, `UC26 Edit or Cancel Showtime`, `UC27 Automatic Room Conflict Check`). End time equals start time plus movie running time plus cleaning time (default 15 minutes).
- Temporary 10-minute seat holding with automatic expiry release so a seat is never double-sold (**F3 Online Ticket Booking** — `UC07 Select Seats & Hold 10 min`).
- Simulated payment and QR e-tickets (**F3 Online Ticket Booking** — `UC08 Pay & Issue QR E-Ticket`).
- Booking history and whole-booking ticket cancellation (**F4 Ticket Management** — `UC09 View Booking History`, `UC10 Cancel Ticket`).
- Film revenue screens for **Film Distributors** (**F5 Distributor Portal** — `UC11–UC14`) and sales statistics / sold-ticket lookup for **Administrators** (**F6 Cinema Management** — `UC15–UC19`, `UC21`, `UC25`).
- Generative AI features (**F7 AI Assistant** — `UC22 View AI Spoiler-free Summary`, `UC23 View AI Personalized Suggestions`). Core booking flows remain usable when the AI service is unavailable.

## Technology Stack

| Component                        | Technology                                                                              |
| :------------------------------- | :-------------------------------------------------------------------------------------- |
| Front-end                        | React 19 + TypeScript + Vite                                                            |
| Back-end                         | Node.js 24 LTS + Express 5 + TypeScript                                                 |
| Database                         | PostgreSQL (shared on Supabase; PostgreSQL 18 locally) + node-postgres + SQL migrations |
| AI Service                       | Google Gemini API (called server-side via the AIProvider adapter)                       |
| Project Management               | JIRA                                                                                    |
| Source Control and Collaboration | Git and GitHub                                                                          |

## Getting Started

```bash
# 1. Clone the repository
git clone https://github.com/bicdiep/CineHub.git
cd CineHub

# 2. Create the local environment file from the template
cp .env.example .env

# 3. Set DATABASE_URL in .env to the team's shared Supabase connection string
#    (ask the project owner; see docs/supabase-setup.md)

# 4. Install dependencies using the locked versions
npm ci

# 5. Start the back-end in one terminal
npm run dev:api

# 6. Start the front-end in another terminal
npm run dev:web
```

Open `http://localhost:5173`. The front-end proxies `/api` requests to the back-end at `http://localhost:3000`.

### Database

The team shares a single PostgreSQL database on **Supabase**. Use the **Session pooler** connection string and keep `?uselibpqcompat=true&sslmode=require` at the end. Instructions for creating a new Supabase project, applying the schema, loading demo seed data, and troubleshooting are documented in [docs/supabase-setup.md](docs/supabase-setup.md).

To work offline against a local database, run `docker compose up -d db`, set `DATABASE_URL=postgres://cinehub:cinehub_dev@localhost:5432/cinehub` in `.env`, and apply `db/migrations/schema.sql` (see [db/migrations/README.md](db/migrations/README.md)). Integration tests always use a separate `TEST_DATABASE_URL`; never point it at the shared Supabase database.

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
| Elaboration  | Sprint 2 | 19/10 – 01/11 | `prototype-s2`         |
| Elaboration  | Sprint 3 | 02/11 – 13/11 | `elaboration-baseline` |
| Construction | Sprint 4 | 14/11 – 27/11 | `pa4-demo`, `build-1`  |
| Construction | Sprint 5 | 28/11 – 12/12 | `build-2`              |

Milestone tags mark project-wide snapshots:

- `prototype-s2`: internal prototype at the end of Sprint 2.
- `elaboration-baseline`: approved architecture and project baseline at the end of Sprint 3.
- `pa4-demo`: PA4 demonstration build snapshot (SDP v1.3 Section 4.3.4) before Build 1 bug fixes.
- `build-1`: Build 1 beta release and end-to-end demonstration at the end of Sprint 4.
- `build-2`: Build 2 final release at the end of Sprint 5.

Tags are annotated Git tags prepared by the Configuration and Build Manager. Under the normal workflow, each tag points to an integrated, buildable commit on `main`. Detailed milestone scope, tagging procedures, and approved exceptions are documented in [CONTRIBUTING.md](CONTRIBUTING.md). A tag represents a snapshot of the entire project at a milestone, not a separate branch for one feature or team member.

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

The `main` branch is protected and must always remain buildable. All changes enter `main` through a Pull Request linked to a JIRA issue and reviewed by at least one other team member. The Configuration and Build Manager merges approved PRs once all required checks pass.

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
