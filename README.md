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
the experts and the teams with a search filter. It is also where experts and teams are authored.

## Use: inviting experts

An expert is a persona (who they are), not a model. When a question needs domain depth beyond the agent's own
knowledge, or a different kind of model would answer it better, the agent invites one or two experts as subagents. The
roster skill carries that policy, the persona files and the invite recipe:

1. Read the expert's persona file; everything after its frontmatter is the persona prompt.
2. Spawn it as a subagent with `name` set to the expert's slug and `task` set to the persona body, a blank line, and
   a complete brief.
3. When the expert names a `role`, call `role_spawn_with_fallback` with that `role`; otherwise call the native
   `pi__subagents__tools__spawn`. Wait for the answer and fold it in, naming the expert consulted.

Teams follow the same pattern: the team's skill tells the coordinator how to run it, and the coordinator is spawned
with `name` set to the team id (`team-research`) and the team's role when it names one. Members are spawned with
`name` set to their expert slug. Those names are the convention that lets other plugins (pi-roam-context) recognise a
roster expert or team without any dependency.

## Relationship to ekajaya.role

Roster never picks a model. An expert or team may name a role in its frontmatter (`role: slow`); ekajaya.role owns
everything else about it — the model, the thinking level, fallback chains, the disabled switch, usage statistics and
its own editor. The join is deliberately three strings and one fetch, with no import and no shared package:

| Roster needs | Contract | Without role installed |
| --- | --- | --- |
| Who the brain is | `role: <name>` in the expert's or team's frontmatter | no role: the default spawn is used |
| Actually run it | the tool name `role_spawn_with_fallback` in the skill text; the agent calls it, never roster's code | the skill falls back to the native spawn |
| Show or validate it | role's public catalog route `/x/ekajaya.role/catalog`, the same JSON as `~/.config/pi/roles.catalog.json` | the role column and picker hide; no findings |

Roster reads role's catalog only to show `expert → role → model` in the skill and the app, and to warn about a role
that is missing or disabled. Role does not know roster exists.

## Authoring

Add or edit an expert or team in the Roster app: the form writes `~/.config/pi/roster/experts/<division>/<slug>.md` or
`~/.config/pi/roster/teams/<id>.md` through two write routes (`POST /x/ekajaya.roster/expert`,
`POST /x/ekajaya.roster/team`) and the watcher rebuilds the catalog and skills. Files are the source of truth; the
same files can be edited by hand or by an agent.

A bundled expert is copied into the person's folder on start. A copy that differs from what the bundle last shipped
is the person's own: bundle updates leave it alone, and the catalog marks it `provenance: "user"` instead of
`"bundled"`.

## Catalog contract

`~/.config/pi/roster/catalog.json` and `GET /x/ekajaya.roster/catalog` serve the same JSON, publicly, as a versioned
contract for other plugins (pi-roam-context reads it; Fleet, persistent and proactive may). Existing fields keep their
meaning and new fields are additive and optional for readers; a rename or removal bumps `format`. Consumers read only
the fields they need, never import roster, and treat an absent route as "roster not installed".

```json
{
  "format": 2,
  "generatedAt": "…",
  "divisions": [{ "id": "academic", "count": 7 }],
  "experts": [{
    "format": 1, "slug": "…", "name": "…", "description": "…", "division": "…",
    "emoji": "…", "color": "…", "vibe": "…",
    "role": "slow",
    "source": "dsh-agency-agents@176b17c",
    "path": "…",
    "provenance": "bundled"
  }],
  "teams": [{
    "format": 1, "id": "team-research", "name": "…", "description": "…",
    "tags": ["…"], "goal": "…", "constraints": "…", "deliveryRequirements": "…",
    "examples": ["…"], "coordinatorTemplateId": "research", "role": "slow",
    "members": [{ "expertSlug": "…", "duty": "…", "instructions": "…" }],
    "source": "…", "path": "…", "body": "…", "provenance": "bundled"
  }],
  "findings": [{ "file": "…", "level": "warning", "message": "…" }]
}
```

## Install

```sh
git clone https://github.com/ekajaya740/pi-roam-roster
pi-roam plugin install ./pi-roam-roster
```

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

Tests set `PI_ROAM_ROSTER_DIR`, `ROSTER_SKILL`, `ROSTER_CATALOG_DIR`, `ROSTER_ROLES_CATALOG` and
`PI_ROAM_ROSTER_VENDOR` to a temporary folder.

## Layout

```text
plugin.ts            the plugin's name
contract.ts          the app and route names shared by server and page
server.ts            copy, validate, write, authoring routes and the public catalog route
catalog.ts           the runtime: paths, install, validate, catalog, skills, save
format.ts            frontmatter parser, record validators and file writers
web.tsx              the Roster app: catalog, expert form, team form
scripts/vendor-dsh.ts  the vendor generator and its validation
vendor/              personas, teams, manifest, upstream license and notice
```

## Licenses

This plugin's own code is MIT (`LICENSE`). The vendored personas are MIT from AgentLand / Michael Sitarzewski; the
snapshot and its documentation are Apache-2.0 from MichengAI. See `CREDITS.md`, `vendor/UPSTREAM.md`,
`vendor/LICENSE-agency-agents` and `vendor/NOTICE-dsh`.
