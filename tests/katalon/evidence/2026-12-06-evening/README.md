# Evening verification — 6 December 2026

CH-106 / SCRUM-124. Application build-1 at c9af18f676216def880517230edc6ae239602d9f.
Test source ce3be72ffa0153b068282f308c304cfcb3d2a55e; no test-code changes during this rerun.
Katalon Studio 11.7.0, Windows 11, Chrome 158.0.8127.108, ChromeDriver 158.0.8127.107.
Local profile: local-demo (ignored); base URL http://localhost:5173.

- Individual empty-fields case: Pass, 20.554 seconds; started 23:34:44 UTC+07.
- Suite UC02_Build1: 3 Pass / 0 Fail / 0 Error / 0 Skipped, 55.348 seconds;
  started 23:35:40.778 UTC+07. Same three logical cases, not three additional cases.
- Valid login covered Customer /, Admin /admin and ACTIVE Distributor /distributor,
  authenticated roles and logout invalidation.
- Invalid credentials covered wrong password and unknown email with identical generic errors.
- Empty fields covered both-empty, email-empty and password-empty.

The task owner independently recorded and ran two practice cases at 23:21 and 23:29.
Those local practice scripts remain unchanged and are not included in the submitted suite:
their checks are narrower than the canonical cases. The empty-fields individual run and
full-suite rerun here were operated by Codex through Katalon Studio under the owner's authorization.
Earlier individual evidence remains under evidence/2026-12-06; it is not replaced.

Files ending .redacted.txt are copies of native Katalon log/XML output with demo
passwords and WebDriver session identifiers removed; originals remain local.
Screenshots are native test captures. sha256.json covers the shared evidence files.
Diệp review and PR merge remain pending; no acceptance or Jira Done is claimed.
