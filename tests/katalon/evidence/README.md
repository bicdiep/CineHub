# UC02 execution evidence

Latest verification: [6 December evening rerun](2026-12-06-evening/README.md).
The empty-fields case passed independently, followed by UC02_Build1 with
3 Pass / 0 Fail / 0 Error. Earlier evidence below remains retained history.

AUT: build-1 / c9af18f676216def880517230edc6ae239602d9f.
Test source: ee30687c9c97bede8a577498bc6d1e1dfdc42d93.
Executed through Katalon Studio 11.7.0 on Windows 11, Chrome 158.0.8127.108,
ChromeDriver 158.0.8127.107, localhost:5173. All final runs used fresh incognito
browser sessions. Existing demo accounts were used without resetting or seeding.

Final individual runs: **3 Pass, 0 Fail**. Final suite: **3 Pass, 0 Fail**.
These are two execution modes of the same three scenarios, not six unique cases.
The CSV distinguishes individual execution times from the suite start time.
All times are actual machine times in UTC+07:00 (5–6 December 2026), not the
original November schedule. Tester/task owner: Đoàn Hàm Triêm; browser execution
was automated by Katalon under Codex orchestration.

The `2026-12-06` directory contains console output, exported native execution
records, suite JUnit results and UI screenshots. Native execution records retain
password values even with masked input; the shared text exports explicitly redact
the known demo passwords; trailing spaces in exported text are normalized.
Original local reports remain in Studio/Temp and are
not committed. `sha256.json` hashes the shared exported files.

## Earlier attempts and resolution

- Initial empty-field execution could not start Chrome: bundled driver 156 did
  not match Chrome 158. Studio's official updater installed driver 158.0.8127.107.
- Initial valid-login runs stopped on missing password configuration. Refreshed
  local profiles and blank public profile variables resolved initialization.
- A restart produced a Groovy AST compiler/cache error. Project > Close and Clean
  up, then reopening the project rebuilt it with zero IDE errors.
- An assertion initially read a non-existent `data.role`; the build-1 `/auth/me`
  contract has top-level `role` and `distributorStatus`. Corrected the test helper.
- Chrome's demo-password warning interfered with the Distributor logout check.
  Fresh incognito test sessions avoid password saving and completed all checks.
- First wrong-password execution failed before testing the app because Chrome's
  renderer could not start. One rerun succeeded; the subsequent suite also passed.

These setup/script attempts are not product failures and are not counted in the
final Pass totals. Original local attempt logs are retained in Katalon Temp.
No Jira bug, review approval, PR merge or task completion is inferred from this
evidence. Diệp still reviews the scripts and actual results before merge.
