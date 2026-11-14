# CI and protected `main`

## CI checks

The `CI` workflow runs for pull requests targeting `main` and every push to
`main`. It installs the lockfile dependencies, checks the Jira reference,
linting, formatting and TypeScript types, runs the backend health service tests,
then builds the frontend and backend.

The single required check is **`build-lint-test`** (displayed as `CI / build-lint-test` in the UI). Configure it as a
required status check only after the first workflow run publishes that check on
GitHub.

## Pull request requirements

- Create a short-lived branch from the latest `main` using
  `<feature|docs|tests>/SCRUM-<number>-<short-name>`.
- Put the same `SCRUM-<number>` in the PR title.
- Add a direct Jira issue URL in the PR body, using the key from the branch.
- Request review from at least one other team member. The PR needs one approval;
  new commits dismiss stale approvals and review conversations must be resolved.
- The Configuration and Build Manager merges after the required checks and
  review pass. Use squash merge as the project default.

The PR validation compares the branch key, title key and linked Jira URL key.
It verifies the key is present in the URL but cannot verify that the Jira issue
exists or that GitHub and Jira are connected to each other.

## Enable GitHub enforcement

Import `.github/rulesets/protect-main.json` in the repository's **Settings →
Rules → Rulesets**, then confirm the resulting ruleset targets `main`, requires
the `build-lint-test` check and one approving review, dismisses stale
approvals, requires resolved conversations, and blocks deletion and force
pushes. The JSON is a configuration template; adding it to the repository does
not activate a GitHub ruleset by itself. GitHub must run the workflow once
before the required check can be selected reliably.

Set repository merge options to allow squash merge and disable direct pushes
to `main`. Do not add bypass actors. GitHub rulesets require an eligible GitHub
plan and repository permission; verify the ruleset status is **Active** after
import. Until then, these protections are not enforced by GitHub.
