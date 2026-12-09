# UC01 Register Account — SCRUM-142 / CH-124

Reviewer: Dương Thị Bích Diệp. Default application baseline: immutable `build-1`, commit
`c9af18f676216def880517230edc6ae239602d9f`. A separately recorded rerun uses main
`d9e2144b0687ca0b53d7bfd27520da273d16cc68` with a private Supabase project.
This extends the CH-106 Katalon project
at `tests/katalon`; it does not modify application code or move the release tag.

## Scenarios

| Case       | UI actions and expected results                                                                                                                                                                                                           |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TC-UC01-01 | Register a Customer with a new UUID email; `/login?registered=1` and Vietnamese success notice; remain anonymous until login; new credentials authenticate with role `CUSTOMER` and redirect to `/`.                                      |
| TC-UC01-02 | Create its own unique account via UI, then submit a second registration with the same email and different password; exact duplicate-email notice, remain on `/register` and anonymous; original password still authenticates as Customer. |
| TC-UC01-03 | Submit different password/confirmation; exact confirmation field error and `aria-invalid=true`, remain on `/register` and anonymous; attempting login with the rejected credentials produces the generic invalid-credentials message.     |

These are the three alternatives selected from the task: successful Customer,
duplicate **email**, and password mismatch. Duplicate tax code and invalid email
are not claimed by these cases. Each case opens/closes its own incognito browser
in `try/finally`, creates fresh UUID data, and can run alone or in any order.
The duplicate case never depends on the successful-registration case.

## Setup and execution

1. Install/activate Katalon Studio and use a ChromeDriver compatible with Chrome.
   Studio GUI execution is sufficient; no Runtime Engine subscription is required.
2. Serve the unmodified `build-1` checkout separately from this test worktree.
   Use a **dedicated QA database** and apply only the baseline's numbered SQL
   migrations in order. No demo account seed is required for UC01. Never run these
   registration tests against the team's shared/production database.
3. Start the API and frontend from that application checkout. For example:

   ```powershell
   npm run dev:api
   npm run dev --workspace @cinehub/web -- --host localhost --port 5173 --strictPort
   ```

   Execute these in separate terminals. Configure the API's database and origins
   locally; the frontend proxies `/api` to the baseline API on port 3000.

4. Open `tests/katalon/CineHub.prj` in Studio. Select `build-1` or an ignored
   `local*.glbl` profile containing `baseUrl`, `autRoot`, and `tester`. These values
   can also be supplied by `CINEHUB_BASE_URL`, `CINEHUB_AUT_ROOT`, and
   `CINEHUB_TESTER`. `autRoot` points to the **application checkout**, not this
   test-source worktree. No existing account password is needed.
5. Run each `Test Cases/UC01/TC-UC01-*` separately using Chrome, then run
   `Test Suites/UC01_Build1`. The suite has no driver reuse and no automatic retries.
   By default, preflight rejects a different HEAD, moved build-1 tag, or tracked edits.
   For an explicitly recorded alternative baseline, set the full 40-character
   commit through `CINEHUB_EXPECTED_AUT_COMMIT`, a private profile's
   `expectedAutCommit`, or `EXPECTED_AUT_COMMIT=` in the AUT checkout's ignored
   `.env.katalon` file (useful when Studio caches generated global variables).
   Exact HEAD and clean tracked files remain mandatory. Record alternative runs
   separately; the historical suite name `UC01_Build1` does not identify the AUT.
   Also record process startup origins: checking Git alone cannot attest which
   server is serving an arbitrary URL.

The scripts exercise registration/login through the UI; a read-only same-origin
`/auth/me` request verifies session/role outcomes. Account creation is not bypassed
with an API seed. Locators use labels/autocomplete and scoped semantic elements,
not generated React IDs. Password values are generated at runtime and entered
with `setMaskedText`.

## Test data and evidence

Email domain `example.test` and UUID per fixture avoid collisions across cases
and reruns. The success and duplicate cases retain their own QA account in the
dedicated test database (two created accounts per full suite); the mismatch case
must not create one. No account deletion/reset is performed. Dispose of the local
QA database through the team's normal environment process when no longer needed.

Native reports/screenshots stay in ignored `Reports/` and local Studio temporary
folders. Katalon native logs may still contain arguments despite masked UI input;
inspect and redact generated passwords, session identifiers, cookies/tokens before
sharing. Commit a compact execution summary and selected evidence, not repeated
full console/XML logs. Record actual times/timezone, tester/operator, Studio,
Chrome/driver, AUT and test-source commits, profile, dedicated database provenance,
individual/suite results and any failed attempts. Do not label a blocked run Pass.

The CH-106 project scaffold/profile files are preserved byte-for-byte from
`tests/SCRUM-124-katalon-final` because PR #33 is still a dependency. No UC02
practice edits or historical bulk logs are copied into this task. After PR #33
merges, the identical scaffold should already exist and the UC01 addition remains
independent. Do not mark SCRUM-142 Done until review and merge are complete.

The root ESLint configuration also preserves CH-106's narrow ignore for
`tests/katalon/Test Suites/**/*.ts`: Katalon uses this suffix for XML suite metadata.
Application TypeScript remains linted normally.

## Private Supabase rerun

Follow the group's `docs/supabase-setup.md` in the recorded main checkout to create
a separate QA project, apply `db/migrations/schema.sql`, and run the existing full
demo seed. Keep database passwords, demo passwords, service-role keys, and local
profiles in ignored files. Point `autRoot` at that clean application checkout,
record its exact commit as above, and start both servers from it. Do not change
the default build-1 profile to silently point at main.

The 8 December rerun passed all three scenarios in 43.125 seconds on main with
the private Supabase seed. Two prior baseline setup failures are disclosed in
`evidence/uc01-supabase-20261208`; they did not execute business assertions.
Original build-1 evidence stays in `evidence/uc01-20261208`.

## References

- Jira SCRUM-142 / CH-124 and dependency SCRUM-124 / CH-106.
- Build-1 `RegisterPage.tsx`, `LoginPage.tsx`, `validation.ts`, accounts API.
- [Katalon Studio execution](https://docs.katalon.com/katalon-studio/execute-tests/execute-a-test-case/).
- [Masked text keyword](https://docs.katalon.com/katalon-studio/keywords/keyword-description-in-katalon-studio/web-ui-keywords/webui-set-masked-text).
