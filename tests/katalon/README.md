# CineHub UC02 Katalon tests

CH-106 / SCRUM-124. Reviewer: Dương Thị Bích Diệp.

This Katalon Studio WebUI project tests the immutable application **build-1** tag,
resolved commit `c9af18f676216def880517230edc6ae239602d9f`. Test sources live on the
task branch based on current `main`; the application under test runs separately
from an unchanged build-1 checkout. Do not move the release tag to add these tests.

## Scenarios

| Case | Inputs and assertions | PA4 trace |
| --- | --- | --- |
| TC-UC02-01 | Valid Customer → `/`, Admin → `/admin`, Active Distributor → `/distributor`; authenticated `/auth/me` role matches; logout invalidates session. All three roles are required. | UC02 UI01–UI03 |
| TC-UC02-02 | A known Customer's wrong password and a generated unknown email produce exactly the same Vietnamese generic error; session remains unauthenticated. | UC02 UI06–UI07 |
| TC-UC02-03 | Both fields empty, email empty and password empty; required-field errors, login page retained and no authenticated session. | UC02 UI08–UI10 |

Each case can run alone, in any order, or as `Test Suites/UC02_Build1`. Every
variant opens its own browser and closes it in `finally`; the suite does not reuse
a driver. Chrome uses an isolated incognito session so demo passwords are not saved.
Tests use the UI for login/validation and same-origin `/auth/me` only to
verify session outcomes. They do not bypass login with API-created sessions.
Pending Approval/Rejected Distributor testing is optional and is not claimed by
these three scenarios. Empty-field tests do not prove all backend input validation.

## Installation and safe prerequisites

1. Install [Katalon Studio](https://docs.katalon.com/katalon-studio/get-started/install-katalon-studio)
   from the official vendor and activate your own account. Studio GUI execution
   and paid Runtime Engine execution are different; this task requires Studio,
   not a new paid subscription. Use the compatible Chrome driver through Studio's
   Tools → Update WebDrivers if needed. Record installed versions.
2. Keep the application checkout separate from this test checkout. From the
   existing application repository, for example:

   ```powershell
   git fetch origin --tags
   git worktree add --detach D:\CNPM_review\CineHub-build1 build-1
   cd D:\CNPM_review\CineHub-build1
   git rev-parse HEAD
   npm ci
   ```

   Expected HEAD: `c9af18f676216def880517230edc6ae239602d9f`. Set up its local
   `.env` using `.env.example` and a dedicated QA database. Apply that baseline's
   migrations and follow `database/seeds/README.md` for demo accounts. Do not
   truncate shared Supabase data or reset other testers' passwords. The seed
   supplies account identifiers, not a universal password. `autRoot` must point
   to the application checkout actually serving the URL, not this test checkout.
3. In two terminals at that **build-1** application root, start:

   ```powershell
   npm run dev:api
   ```

   ```powershell
   npm run dev --workspace @cinehub/web -- --host localhost --port 5173 --strictPort
   ```

   Confirm both processes started successfully, the URL is CineHub, and Vite
   proxies `/api` to the intended build-1 API. The script checks the checkout tag,
   HEAD and absence of tracked changes; this alone cannot prove the running
   process originated from that checkout. Record startup/baseline evidence.
4. Open `tests/katalon/CineHub.prj` in Katalon Studio. Select the `build-1` profile.
   Set `baseUrl`, `autRoot`, `tester` and the three demo account pairs. Password
   globals are blank in Git. Configure their values in an ignored local profile in
   Studio, or launch Studio from a process with the variables below. Do not paste
   real credentials into committed profiles, console commands or screenshots.

| Profile variable | Environment override | Default |
| --- | --- | --- |
| baseUrl | CINEHUB_BASE_URL | `http://localhost:5173` |
| autRoot | CINEHUB_AUT_ROOT | Required build-1 application root |
| tester | CINEHUB_TESTER | Required actual tester name |
| customerEmail | CINEHUB_CUSTOMER_EMAIL | `customer-a@scrum84.example.test` |
| customerPassword | CINEHUB_CUSTOMER_PASSWORD | Required; never commit |
| adminEmail | CINEHUB_ADMIN_EMAIL | `admin@scrum84.example.test` |
| adminPassword | CINEHUB_ADMIN_PASSWORD | Required; never commit |
| distributorEmail | CINEHUB_DISTRIBUTOR_EMAIL | `distributor@scrum84.example.test` |
| distributorPassword | CINEHUB_DISTRIBUTOR_PASSWORD | Required; never commit |
| wrongPassword | CINEHUB_WRONG_PASSWORD | Deliberately invalid demo value, must differ from real Customer password |
| genericMessage | CINEHUB_GENERIC_MESSAGE | `Email hoặc mật khẩu không đúng.` |
| requiredMessage | CINEHUB_REQUIRED_MESSAGE | `Vui lòng nhập thông tin bắt buộc.` |

Environment values override profile globals. Never populate default tracked
password values. If using a local profile copy, name it `local*.glbl` (ignored by
Git). Use the same global variable names. The valid-login case verifies the
Distributor fixture is ACTIVE; missing/incompatible fixtures fail, rather than
silently passing or skipping that role.

## Run in Studio

1. Select `Test Cases/UC02/TC-UC02-01_ValidRoleRedirect`, choose Chrome, Run.
2. Run `TC-UC02-02_GenericWrongPassword` and `TC-UC02-03_EmptyFields` separately.
3. Run `Test Suites/UC02_Build1` on the same profile and Chrome. Retry only after
   diagnosing a failure; retain the original failed run and explanation.
4. Review the actual Log Viewer/Console results and screenshots. Missing config,
   browser/driver errors, authentication/activation barriers or unavailable API
   are execution gaps. Do not replace them with Pass, or count Node tests as
   Katalon results.

The required-field locators follow `aria-invalid` and the corresponding visible
error. Selectors avoid transient React IDs; password fields use
`autocomplete=current-password` so the Show/Hide control does not break them.
Update locators only after confirming an intended application change; preserve
the original execution result.

## Evidence and handover

Katalon writes local reports and screenshots under `Reports/` (ignored). Review
them for secrets before sharing; never include cookies, CSRF tokens or passwords.
Record Studio, OS, browser and driver versions, tester, real execution date/time
and timezone, base URL, application tag/full commit, test-source commit, profile,
fixture revision, status and paths to the native report/Console/screenshots.

Use `evidence/execution-record.csv` as the execution register. Populate
one row per actual run; preserve role/validation variant detail in the native
report. Keep individual-case and suite executions distinguishable. Do not change
Not Run to Pass until the corresponding Katalon assertions finish successfully.
Diệp reviews the source and actual run evidence; the build manager merges the
reviewed PR. No merge, approval or successful execution is pre-recorded.

## Sources

- CH-106 / SCRUM-124 task description; UC02 UCS v1.2 and PA4 UI01–UI10 cases.
- Application tag build-1: LoginPage, TextField, PasswordField, validation, auth API.
- [Execution profiles and protected globals](https://docs.katalon.com/katalon-studio/data-driven-testing/global-variables-and-execution-profile).
- [Masked password input](https://docs.katalon.com/katalon-studio/keywords/keyword-description-in-katalon-studio/web-ui-keywords/webui-set-masked-text).
- [Official Katalon project structure examples](https://github.com/katalon-studio-samples/katalon-web-automation).
