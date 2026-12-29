# Upstream

This roster vendors English expert personas and five review teams from MichengAI's dsh-agency-agents.

- Source: https://github.com/MichengAI/dsh-agency-agents
- Commit: `176b17c82388be93497b258ee12f6ebb9f28d4f2`
- Version: 1.6.5
- Snapshot: 331 personas in 22 divisions, 5 teams.

## Personas

- Every `assets/agency-agents/<division>/<name>.md` except `UPSTREAM.md` becomes
  `vendor/personas/<division>/<name>.md`.
- `slug` is the upstream file name without `.md`; `name`, `color`, `emoji` and `vibe` are kept as they are.
- `description` is the upstream `descriptionEn` verbatim. The upstream `description` is Chinese and is dropped.
- The body after the frontmatter is upstream's, byte for byte; every body hash is pinned in `vendor/manifest.json`.
- `source` records the snapshot as `dsh-agency-agents@176b17c`.

## Teams

- `vendor/teams/<id>.md` comes from the five teams in `src/team-contract.ts` (`BUILTIN_TEAMS`), with the English
  name, description, tags, goal, examples and delivery requirements from `src/team-content-en.ts`.
- Members pair the contract's `expertSlug` order with the English content's `assignments` (duty, instructions).
- `coordinatorTemplateId` is the team's own template (`product`, `technical`, `content`, `data`, `research`).
- The team body is `TEAM_PROMPTS_EN[coordinatorTemplateId]` from `src/team-prompts-en.ts`, verbatim.

## The one translated string

Upstream keeps the team constraints sentence in Chinese only. This roster uses:

> Analyze and review only; state clearly when evidence is insufficient; do not modify or publish without authorization.

Nothing else is translated.

## Licensing

- Personas: MIT, copyright (c) 2025 AgentLand Contributors. Full text in `vendor/LICENSE-agency-agents`.
- dsh-agency-agents source and documentation: Apache-2.0, copyright 2026 dsh-agency-agents contributors.
- Chinese translations upstream: MIT, copyright (c) 2026 jnMetaCode, and the English originals credited to
  Michael Sitarzewski.
- `vendor/NOTICE-dsh` is dsh's NOTICE copied verbatim. It is in Chinese by design and is the only non-English file
  in this vendor tree; the English-only rule applies to the files generated from it.

See `CREDITS.md` for the credits this package ships.

## Regenerating

```sh
bun scripts/vendor-dsh.ts            # needs the checkout at /tmp/dsh, or --source <dir>
bun scripts/vendor-dsh.ts --check    # regenerates into a temporary folder and diffs
```

The generator checks 331 personas, 22 divisions, 5 teams, an English
description on every persona, no Han character in any generated file, every team member resolving to a persona, 2 to 8
members a team, and every persona body hash against upstream.
