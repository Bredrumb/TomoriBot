# TomoriBot

TomoriBot is a Discord AI chatbot built with TypeScript, Bun and discord.js. It supports multiple
providers and personas, persistent memory, tools and self-hosting.

## Before editing

- Trace the affected flow in source. Read its page under `docs/en/architecture/` for ownership and
  constraints across components. Use `docs/README.md` to find it. If the two disagree, follow the
  code and correct the page in the same change.
- Make the smallest change that solves the problem. Reuse an existing pattern, Bun, discord.js or
  an installed dependency. Check every caller before fixing a shared function. Extract a helper
  only for a second real caller. Skip fallbacks, shims and options for unreachable states.
- Before deleting apparently unused production code, check for dynamic callers and run
  `git grep <symbol> release -- src tests` to find callers on `release`.
- Before adding an unrequested CI job, environment variable, test or abstraction, state what
  the smaller option loses. If you can't name a concrete loss, skip the addition. Verify adjacent
  issues in source and report them separately.
- Classify each review finding before acting. Accept now, defer with a concrete trigger, decline
  on maintenance cost, or reject a false or already handled premise. Severity measures impact.
  Implement only accepted findings.

## Project rules

- Use strict TypeScript, typed interfaces or schemas, two spaces, double quotes and `@/*` imports
  for `src/*`. Avoid `any`. See "Conventions" in `docs/en/contributing/development-tasks.md`.
- Validate user input, provider responses, URLs and stored JSON. Trust typed internal values.
  Preserve `validateRemoteUrl`, secret redaction and safeguards against data loss.
- Keep application SQL in the owning repository, including module-local repositories. Use Bun SQL
  template literals. Include required migrations. Invalidate affected caches in the write path
  only after the write succeeds.
- Default to a named constant in the owning module. Reserve environment variables for deployment
  choices, one per setting. Store runtime user and server settings in the database.
- Log through `log` with metadata. Call `reportProviderFailure` where failures become results,
  replies or tool errors. Include available status and body after removing the request credential.
  Expected refusals (bad input, cancellation, auth or quota on a user's key) get a metric and a
  warning. Show provider text to users only in the gated `Show Full Error` modal. Keep it out of
  public replies and tool results.
- Use slash commands only. Acknowledge within 3 seconds by reply, deferral or modal. Modal and
  pagination helpers acknowledge the interaction themselves, so never defer before calling them.
- Use `localizer()` for all user-facing text, including metadata and choices. Author changed keys
  in `src/locales/en-US/`. Other locales fall back to English. Use `{option_name}_description` for
  option descriptions and `{choice_value}_option` for choice labels. Leave title status circles to
  `statusTitle.ts` and panel wrapping to `buildPanelContainer()`.
- Omit comments by default. Explain only constraints the code cannot express. For a deliberate
  shortcut, name its limit and the trigger to replace it. The only allowed JSDoc is a single-line
  `/** @public <caller> */` Knip exemption for release-only or dynamically imported exports.
  List each added comment and its reason in the final report.
- In docs, comments, tests and locales use invented identities. Give reasons without personal
  attribution. Omit development dates. Keep dates relevant to the subject and refresh `Updated on:`
  when revising `docs/en/wiki/threat-models.md`. Never use prose em dashes, en dashes or spaced
  double hyphens in docs, comments or locale strings.
- All tracked docs are public, including hidden pages, the wiki and `release`. Use placeholders
  for production names, IDs and IPs. Never copy credentials into docs or agent memory.

## Read by task

Before editing, read only the sections that apply to the task. Recheck the table if the scope
changes. For unlisted tasks, consult `docs/en/contributing/README.md`. Resolve short paths under
`docs/en/contributing/`. Paths starting with `docs/` or `tests/` start at the repository root.

| Task | Read first |
|---|---|
| Add or edit comments | `policies/comments.md` through "Dashes" |
| Write tests | "Tests" in `development-tasks.md` |
| Choose a fixture or assertion helper | Helper table in `tests/helpers/README.md` |
| Change test structure, locale coverage or fixtures | "Shape", "Locales" or "Fixtures" in `testing/maintainable-tests.md` |
| Assess review findings | "Review findings" in `development-tasks.md` |
| Edit docs | "Audience" and relevant sections of `localization/docs-authoring.md`, including "Architecture scope" for architecture pages |
| Add a dependency | `policies/dependency-security.md` |
| Decide where a setting belongs or add an environment variable | `extending/env-variable.md` |
| Add a DB column or table | `extending/db-column.md` |
| Choose a command or panel design | `policies/command-archetypes.md` |
| Add a slash command | `extending/slash-command.md` |
| Handle interactions | "Interaction timing rules" in `docs/en/architecture/subsystems/command-system.md` |
| Add a panel or button | `extending/panel.md` |
| Write panel text | `policies/panel-prose-and-layout.md` |
| Add a built-in tool | `extending/builtin-tool.md` |
| Add a feature flag tool | `extending/feature-flag-tool.md` |
| Add a provider | `extending/new-provider.md` |
| Add an event handler | `extending/event-handler.md` |
| Add guild background work, long-lived sessions or shared caches | `docs/en/architecture/subsystems/sharding.md` |
| Add a persona preset | `extending/persona-preset.md` |
| Add a locale | `localization/new-locale.md` |
| Translate docs or READMEs | `localization/docs-site.md` |
| Inspect production | `docs/en/wiki/cloud/hetzner/operations.md` on `release` |

Use `lint-prose` for writing and `sync-locales` for translating a branch's English changes.
If your tool doesn't list a skill, read `.agents/skills/<name>/SKILL.md` directly.

## Before finishing

- Before adding a test, name the behavior or contract at risk and check existing coverage. If
  current checks miss a bug, add or extend the smallest case that fails before the fix.
  For wording-only edits, including persona dialogue, run existing checks. Add a test only if
  the exact wording is required. Assert localized copy by key and other prose by structure or behavior.
- Use the factories in `tests/helpers/` with values production can produce. Skip dedicated test
  suites and CI jobs for `servers/`, installers and devtools.
- Run `bun run test [files]` for relevant tests. Bare `bun test` skips `tests/regression/db/`
  because only the wrapper provisions the disposable database. A skip is not a pass.
- Run `bun run check` and `bun run lint`, plus `bun run check-locales` for localization or command
  metadata changes. Check files outside their coverage separately. Use `bun run audit-comments`
  for comments and `bun run vl` for the full suite. Check the `vl-status` summary for skipped gates
  even when it says `PASS`. Report any skipped checks relevant to the change.
- Update the owning page in the same change when its explanation becomes inaccurate or a new
  contract, constraint or workflow spans components. Add a page only if none owns the topic.
  Update `docs/README.md` for added, removed or renamed pages. Keep proposals in `plans/` and
  change history in Git.
- Fix stale rules, commands and paths in this file with the change. Add a permanent rule only to
  replace one or prevent a recurring defect. Put other detail in a guide or skill.

## Branches

Shared fixes go from `main` to `release`. Never merge `release` into `main`. The next forward merge
can silently delete release-only files. Check `git show release:<path>` for missing references.
Edit `deploy/`, `.github/release/`, cloud runbooks under `docs/en/wiki/cloud/` and hosted policies
under `docs/<locale>/legal/` on `release`. Keep `docs/en/self-hosting/` provider-agnostic.
