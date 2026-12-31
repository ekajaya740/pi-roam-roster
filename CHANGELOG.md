# Changelog

## [0.4.1]

### Changed

- The Roster app's page is redesigned: a centered layout with a header, Experts and Teams tabs, a divisions rail
  with counts and a searchable card grid of experts or teams.

## [0.4.0]

### Changed

- Experts and teams run on ekajaya.role roles: frontmatter names `role: <name>`, the skill invites an expert with
  `role_spawn_with_fallback` (name = expert slug), and the skill and app show the role's model read-only. Roster no
  longer picks models or resolves provider strings.
- `roster.json` model overrides and retry chains, and `roster_spawn_with_fallback`, are removed: routing and
  fallbacks belong to ekajaya.role.
- The catalog is format 2, documented as a public versioned contract (file and route serve the same JSON). Experts
  and teams gain `role` and `provenance` (`bundled` or `user`); existing fields keep their meaning.
- A copied persona or team that differs from what the bundle last shipped is treated as the person's own and is
  never overwritten by bundle updates; the state lives in `~/.config/pi/roster/.bundled.json`.

### Added

- The Roster app authors experts and teams: add/edit expert, new/edit team, a role picker fed by ekajaya.role's
  public catalog route (a plain text input when role is not installed), and write routes
  `POST /x/ekajaya.roster/expert` and `POST /x/ekajaya.roster/team` with read routes for the edit forms.
- The roster skill carries the invite policy (when to invite an expert, complete brief, fold the answer in naming
  who was consulted) and the spawn-name convention (expert slug, team id) other plugins match on.
- Advisory findings when a named role is missing or disabled in ekajaya.role (only when its catalog is readable).

## [0.3.0]

### Added

- `roster_spawn_with_fallback`, a direct tool that delegates to native spawn and retries once with `fallbackModel`.
- Provider display names resolve to provider ids; wildcard fallbacks keep the model id.
- The index and team skills use the retry tool when an expert has a fallback.

## [0.2.0]

### Added

- `retry.modelFallback` and `retry.fallbackChains` in `roster.json`, matching omp's shape.
- Exact expert-slug and provider-wildcard chains; `provider/*` destinations keep the model id.
- Resolved `fallbackModel` in the catalog, the index skill, team skills and the Roster app.
- Malformed chains are reported and ignored.
- Persona, team and settings edits rebuild the catalog and skills; the watcher ignores its own generated files.

## [0.1.0]

### Added

- 331 English expert personas in 22 divisions, vendored from dsh-agency-agents at 176b17c.
- Five review teams with English names, duties and guidance.
- A catalog at `~/.config/pi/roster/catalog.json`, a public route, and the Roster app with a search filter.
- A roster skill grouped by division and one skill per team, with the native subagent spawn pattern.
- Optional per-expert model overrides in `~/.config/pi/roster.json`.
