#!/usr/bin/env node
import fs from 'node:fs';
import process from 'node:process';
import console from 'node:console';

function parseArgs() {
  const args = {};
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--')) {
      const [key, ...values] = arg.slice(2).split('=');
      args[key] = values.join('=');
    }
  }
  return args;
}

function getContext() {
  const cliArgs = parseArgs();

  let branchName = cliArgs.branch || process.env.GITHUB_HEAD_REF || '';
  let prTitle = cliArgs.title || '';
  let prBody = cliArgs.body || '';

  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (eventPath && fs.existsSync(eventPath)) {
    try {
      const event = JSON.parse(fs.readFileSync(eventPath, 'utf8'));
      if (event.pull_request) {
        branchName = branchName || event.pull_request.head?.ref || '';
        prTitle = prTitle || event.pull_request.title || '';
        prBody = prBody || event.pull_request.body || '';
      }
    } catch (err) {
      console.warn(`[WARN] Could not parse GITHUB_EVENT_PATH: ${err.message}`);
    }
  }

  return { branchName, prTitle, prBody };
}

function validate() {
  console.log('--- CI Jira Validation Check ---');
  const { branchName, prTitle, prBody } = getContext();

  if (!branchName && !prTitle && !prBody) {
    console.log('[INFO] Running locally with no PR event context. Skipping enforcement.');
    console.log('To test locally, use:');
    console.log('  node scripts/validate-pr-jira.mjs --branch=feature/SCRUM-62-test --title="feat: test [SCRUM-62]" --body="https://jira.example.com/browse/SCRUM-62"');
    process.exit(0);
  }

  console.log(`Branch Name : "${branchName}"`);
  console.log(`PR Title    : "${prTitle}"`);
  console.log(`PR Body (preview): "${(prBody || '').slice(0, 100).replace(/\r?\n/g, ' ')}..."`);

  const errors = [];

  // 1. Validate Branch Name
  // Format: <feature|docs|tests>/SCRUM-<number>-<short-name>
  const branchPattern = /^(feature|docs|tests)\/(SCRUM-\d+)-([a-z0-9-]+)$/;
  const branchMatch = branchName.match(branchPattern);

  if (!branchMatch) {
    errors.push(
      `Branch name "${branchName}" does not match required format: <feature|docs|tests>/SCRUM-<number>-<short-name> (lowercase, hyphens).`
    );
  }

  const branchKey = branchMatch ? branchMatch[2].toUpperCase() : null;

  // 2. Validate PR Title
  if (!branchKey) {
    errors.push('Cannot validate PR Title because Jira key could not be extracted from branch name.');
  } else {
    const titleKeyRegex = new RegExp(`\\b${branchKey}\\b`, 'i');
    if (!titleKeyRegex.test(prTitle)) {
      errors.push(
        `PR Title must contain the matching Jira key "${branchKey}". Current title: "${prTitle}".`
      );
    }
  }

  // 3. Validate Jira URL in PR Body
  if (branchKey) {
    const urlPattern = new RegExp(
      `https://nmcnpm-nhom10\\.atlassian\\.net/(?:jira/)?browse/${branchKey}\\b`,
    );
    if (!urlPattern.test(prBody || '')) {
      errors.push(
        `PR Body must contain a direct Jira issue URL referencing "${branchKey}" (e.g. https://.../browse/${branchKey}).`
      );
    }
  }

  // Report results
  if (errors.length > 0) {
    console.error('\n[FAILED] PR Jira validation failed with the following errors:');
    for (const error of errors) {
      console.error(`  - ${error}`);
    }
    console.error('\nPlease update the branch name, PR title, or PR description to comply with project guidelines.');
    process.exit(1);
  }

  console.log(`\n[SUCCESS] PR passed Jira validation check for key: ${branchKey}`);
}

validate();
