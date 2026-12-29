# Roster

English roster of domain experts and teams for Pi Roam subagents.

The plugin vendors 331 expert personas in 22 divisions and five review teams from a pinned snapshot of
[dsh-agency-agents](https://github.com/MichengAI/dsh-agency-agents). At start it copies them into
`~/.config/pi/roster/{experts,teams}`, validates them, writes `~/.config/pi/roster/catalog.json`, and writes the skills an
agent reads:

```text
~/.config/pi/skills/pi-roam-roster/roster/SKILL.md          the index, by division
~/.config/pi/skills/pi-roam-roster/teams/<id>/SKILL.md      one skill per team
```

The Roster app (`ekajaya.roster.app`) reads the public catalog route `/x/ekajaya.roster/catalog` and shows the divisions,
the experts and the teams with a search filter.

## Use

Open Roster from Pi's app switcher. An agent with the roster skill reads a persona file and passes its body, followed
by the task, to the native subagent tool `pi__subagents__tools__spawn`. There is no summon tool of this plugin's own.

A model can be overridden per expert in `~/.config/pi/roster.json`, and a fallback chain can name the model to retry
with, in the same shape as omp:

```json
{
  "models": { "engineering-software-architect": "console-ollama-cloud/deepseek" },
  "retry": {
    "modelFallback": true,
    "fallbackChains": {
      "console-ollama-cloud/*": ["opencode/*"],
      "engineering-software-architect": ["provider/model"]
    }
  }
}
```

A chain is looked up by the expert's slug first, then by its configured model's provider wildcard. The first usable
entry becomes `fallbackModel` in the catalog, the index skill and the team skills. `provider/*` keeps the model id and
changes only the provider: `console-ollama-cloud/deepseek` + `opencode/*` → `opencode/deepseek`.

The plugin exposes `roster_spawn_with_fallback`, a direct tool that delegates to the native subagent spawn and
retries once with the fallback model when Pi refuses the primary one. It resolves a provider display name to its id
and passes the native answer through, adding `retried`. When an expert has a fallback, the index and team skills call
this tool instead of spawning bare.

## Install

```sh
git clone https://github.com/ekajaya740/pi-roam-roster
pi-roam plugin install ./pi-roam-roster
```

During development: `pi-roam plugin install ~/Documents/01-Projects/pi-roam-roster`.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check      # tsc, Biome, pi-roam plugin check
npm test
```

`npm run vendor:check` regenerates the vendor tree from the pinned checkout into a temporary folder and diffs it. It
needs the dsh checkout at `/tmp/dsh` (`DSH_SOURCE` or `--source <dir>` names another). `npm run vendor` rewrites
`vendor/` and `CREDITS.md` from it.

Tests set `PI_ROAM_ROSTER_DIR`, `ROSTER_SETTINGS`, `ROSTER_SKILL` and `ROSTER_CATALOG_DIR` to a temporary folder.

## Layout

```text
plugin.ts            the plugin's name
contract.ts          the app and route names shared by server and page
server.ts            copy, validate, write, and the public catalog route
catalog.ts           the runtime: paths, install, validate, catalog, skills
format.ts            frontmatter parser and record validators
web.tsx              the Roster app
scripts/vendor-dsh.ts  the vendor generator and its validation
vendor/              personas, teams, manifest, upstream license and notice
```

## Licenses

This plugin's own code is MIT (`LICENSE`). The vendored personas are MIT from AgentLand / Michael Sitarzewski; the
snapshot and its documentation are Apache-2.0 from MichengAI. See `CREDITS.md`, `vendor/UPSTREAM.md`,
`vendor/LICENSE-agency-agents` and `vendor/NOTICE-dsh`.
