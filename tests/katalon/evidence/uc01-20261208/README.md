# SCRUM-142 execution — 8 December 2026

Katalon Studio 11.7.0, Windows 11, Chrome 158.0.8127.108 and ChromeDriver
158.0.8127.107. Tester/task owner: Đoàn Hàm Triêm; Codex operated Studio GUI.
All times below are UTC+07:00. AUT `build-1` at
`c9af18f676216def880517230edc6ae239602d9f`, served from its clean, separate
checkout on localhost:5173. API used a new dedicated local PostgreSQL 18.7 database
`cinehub142_build1_test` with baseline migrations 001–007. No shared Supabase data
or existing demo credentials were used.

| Execution               | Start        | Result                             | Duration                |
| ----------------------- | ------------ | ---------------------------------- | ----------------------- |
| UC01_Build1 suite       | 21:17:37.456 | 3 Pass, 0 Fail, 0 Error, 0 Skipped | 40.968 s (native JUnit) |
| UC01-03 mismatch alone  | 21:18:56.884 | Pass                               | 13.850 s                |
| UC01-02 duplicate alone | 21:19:26.901 | Pass                               | 18.684 s                |
| UC01-01 success alone   | 21:20:08.487 | Pass                               | 13.740 s                |

The three individual runs and suite are the **same three scenarios**, not six
different cases. Reverse-order independent execution required no prerequisite
case. All actual UC01 runs passed on their first execution. Studio initially
restored the old project and showed “Cannot open the test case”; this was resolved
by opening this task's checkout before executing UC01.

Test source is commit `1893e36` (full SHA in `results.json`). The runs preceded
that first source commit; LF-normalized SHA-256 checks confirmed the executed
source files were unchanged when committed. The later evidence commit does not
change test behavior. The ignored local profile supplies only base URL, AUT root
and tester, with no account password.

- `results.json`: results extracted from native JUnit/individual execution logs,
  versions, baseline and source hashes.
- `suite-junit-summary.xml`: native JUnit with environment properties and verbose
  stdout/stderr removed; original root/case attributes and outcomes retained.
- `individual-outcomes.excerpts.xml`: exact case-level PASSED records extracted
  from native individual logs, without their step arguments or environment data.
- Three screenshots: original native captures of success, duplicate-email error
  and confirmation-mismatch error. Password fields remain masked; account details
  shown are synthetic QA data.
- `sha256.json`: hashes of shared evidence. Original native report/log hashes are
  recorded separately in `results.json`; originals remain local in ignored
  `Reports/20261208_211731/UC01_Build1/20261208_211731` and Studio Temp UC01 folders.

Application code and the build-1 tag remain unchanged. These results do not claim
execution against newer UI/DB changes or integrated main. Diệp review, PR merge and
SCRUM-142 Done remain pending at evidence creation.

The initial GitHub CI attempt stopped at ESLint because Katalon's XML suite has a
`.ts` suffix. Preserving CH-106's narrow suite-metadata ignore fixes that parser
configuration; it does not change Katalon scenario behavior or disable application
TypeScript linting. This CI attempt is separate from the successful Studio runs.
