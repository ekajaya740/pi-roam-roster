# Changelog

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
