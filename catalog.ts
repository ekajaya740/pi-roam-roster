// The roster at runtime: the bundled personas and teams are copied into the person's Pi folder, read back and
// validated, the resolved catalog is written atomically, and the skills an agent reads are written beside it. Files
// are the source of truth: editing a copied persona changes what the catalog and the skills say. A copied file that
// differs from its bundled source is the person's own and is never overwritten; the state file remembers what the
// bundle last shipped so unmodified copies still follow bundle updates.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pluginFile } from "@earendil-works/chord/plugins";
import {
	type Finding,
	oneLine,
	type Parsed,
	type Persona,
	type PersonaDraft,
	parseDocument,
	personaFile,
	SLUG,
	type Team,
	type TeamDraft,
	teamFile,
	toPersona,
	toTeam,
} from "./format.ts";

/** The bundled files this plugin ships: the source of every copy under the person's Pi folder. */
export function vendorDir(): string {
	return process.env.PI_ROAM_ROSTER_VENDOR ?? pluginFile("vendor");
}

export type Division = { readonly id: string; readonly count: number };

/** Where an expert's file came from: an untouched copy of the bundle, or a person's own file. */
export type Provenance = "bundled" | "user";

export type CatalogExpert = Persona & {
	readonly provenance: Provenance;
};

export type CatalogTeam = Team & {
	readonly provenance: Provenance;
};

export type Catalog = {
	readonly format: 2;
	readonly generatedAt: string;
	readonly divisions: readonly Division[];
	readonly experts: readonly CatalogExpert[];
	readonly teams: readonly CatalogTeam[];
	readonly findings: readonly Finding[];
};

/** A role as ekajaya.role's file contract (`roles.catalog.json`) lists it: the part the roster reads. */
export type RoleRoute = {
	readonly name: string;
	readonly model?: string;
	readonly thinkingLevel?: string;
	readonly fallbackModel?: string;
	readonly enabled: boolean;
};

/** Where the roster keeps its files: the person's Pi folder, overridable for tests. */
export function paths(): {
	readonly root: string;
	readonly experts: string;
	readonly teams: string;
	readonly catalog: string;
	readonly state: string;
	readonly skill: string;
	readonly rolesCatalog: string;
} {
	const home = homedir();
	const root = process.env.PI_ROAM_ROSTER_DIR ?? join(home, ".config", "pi", "roster");
	const catalogFolder = process.env.ROSTER_CATALOG_DIR;
	return {
		root,
		experts: join(root, "experts"),
		teams: join(root, "teams"),
		catalog: catalogFolder === undefined ? join(root, "catalog.json") : join(catalogFolder, "catalog.json"),
		state: join(root, ".bundled.json"),
		skill: process.env.ROSTER_SKILL ?? join(home, ".config", "pi", "skills", "pi-roam-roster", "roster", "SKILL.md"),
		rolesCatalog: process.env.ROSTER_ROLES_CATALOG ?? join(home, ".config", "pi", "roles.catalog.json"),
	};
}

/** What the bundle last shipped for each file: relative path (`experts/...`, `teams/...`) to content hash. */
type BundleState = { format: 1; files: Record<string, string> };

function readBundleState(file: string): BundleState {
	const empty: BundleState = { format: 1, files: {} };
	if (!existsSync(file)) return empty;
	try {
		const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return empty;
		const files = Reflect.get(parsed, "files");
		if (typeof files !== "object" || files === null || Array.isArray(files)) return empty;
		const result: Record<string, string> = {};
		for (const [key, value] of Object.entries(files)) if (typeof value === "string") result[key] = value;
		return { format: 1, files: result };
	} catch {
		return empty;
	}
}

function sha256(content: Buffer | string): string {
	return createHash("sha256").update(content).digest("hex");
}

/**
 * Copies the bundled personas and teams into the managed folders. A file that differs from what the bundle last
 * shipped is the person's own: it is left as it is, and bundle updates skip it. Unmodified copies follow bundle
 * updates, new bundled files are written and files the bundle dropped are removed when unmodified.
 */
export function installBundled(): void {
	const target = paths();
	const state = readBundleState(target.state);
	const seen = new Set<string>();
	syncFolder(join(vendorDir(), "personas"), target.experts, "experts", state, seen);
	syncFolder(join(vendorDir(), "teams"), target.teams, "teams", state, seen);
	for (const rel of Object.keys(state.files)) {
		if (seen.has(rel)) continue;
		const path = join(target.root, rel);
		if (existsSync(path) && sha256(readFileSync(path)) === state.files[rel]) {
			rmSync(path, { force: true });
			pruneEmpty(dirname(path), target.root);
		}
		delete state.files[rel];
	}
	mkdirSync(dirname(target.state), { recursive: true });
	atomicWrite(target.state, `${JSON.stringify(state, null, "\t")}\n`);
}

/** Removes empty folders down to (not including) the roster root. */
function pruneEmpty(folder: string, stop: string): void {
	let current = folder;
	while (current !== stop && current.startsWith(stop)) {
		try {
			if (readdirSync(current).length > 0) return;
			rmSync(current, { recursive: true, force: true });
		} catch {
			return;
		}
		current = dirname(current);
	}
}

/** Mirrors one folder of the bundle, leaving the person's own files alone and writing only what differs. */
function syncFolder(source: string, target: string, prefix: string, state: BundleState, seen: Set<string>): void {
	if (!existsSync(source)) return;
	mkdirSync(target, { recursive: true });
	for (const entry of readdirSync(source)) {
		const from = join(source, entry);
		const to = join(target, entry);
		const rel = `${prefix}/${entry}`;
		if (statSync(from).isDirectory()) {
			syncFolder(from, to, rel, state, seen);
			continue;
		}
		if (!entry.endsWith(".md")) continue;
		seen.add(rel);
		const bundled = readFileSync(from);
		const bundledHash = sha256(bundled);
		const lastHash = state.files[rel];
		const present = existsSync(to);
		const targetHash = present ? sha256(readFileSync(to)) : undefined;
		// Unmodified: either what the bundle last shipped, or (no state yet) byte-identical to the bundle.
		const modified = targetHash !== undefined && targetHash !== (lastHash ?? bundledHash);
		if (!modified && targetHash !== bundledHash) writeFileSync(to, bundled);
		state.files[rel] = bundledHash;
	}
}

/** Whether a file is an untouched bundled copy or the person's own. */
function provenanceOf(path: string, vendorPath: string): Provenance {
	try {
		if (existsSync(vendorPath) && readFileSync(path).equals(readFileSync(vendorPath))) return "bundled";
	} catch {
		// An unreadable file is the person's own.
	}
	return "user";
}

/** Reads and validates the copied personas, grouped one folder per division. */
function readPersonas(directory: string): { personas: (Persona & { provenance: Provenance })[]; findings: Finding[] } {
	const personas: (Persona & { provenance: Provenance })[] = [];
	const findings: Finding[] = [];
	if (!existsSync(directory)) return { personas, findings };
	for (const division of readdirSync(directory).sort()) {
		const folder = join(directory, division);
		if (!statSync(folder).isDirectory()) {
			findings.push({ file: folder, level: "warning", message: "a persona must sit in a division folder" });
			continue;
		}
		for (const entry of readdirSync(folder).sort()) {
			if (!entry.endsWith(".md")) continue;
			const path = join(folder, entry);
			const parsed = parseDocument(readFileSync(path, "utf8"));
			if ("error" in parsed) {
				findings.push({ file: path, level: "error", message: parsed.error });
				continue;
			}
			const result = toPersona(parsed, { path, division, slug: entry.slice(0, -".md".length) });
			if ("findings" in result) findings.push(...result.findings);
			else
				personas.push({
					...result.persona,
					provenance: provenanceOf(path, join(vendorDir(), "personas", division, entry)),
				});
		}
	}
	return { personas, findings };
}

/** Reads and validates the copied teams. */
function readTeams(directory: string): { teams: (Team & { provenance: Provenance })[]; findings: Finding[] } {
	const teams: (Team & { provenance: Provenance })[] = [];
	const findings: Finding[] = [];
	if (!existsSync(directory)) return { teams, findings };
	for (const entry of readdirSync(directory).sort()) {
		if (!entry.endsWith(".md")) continue;
		const path = join(directory, entry);
		const parsed = parseDocument(readFileSync(path, "utf8"));
		if ("error" in parsed) {
			findings.push({ file: path, level: "error", message: parsed.error });
			continue;
		}
		const result = toTeam(parsed, path);
		if ("findings" in result) findings.push(...result.findings);
		else if (result.team.id !== entry.slice(0, -".md".length))
			findings.push({ file: path, level: "error", message: "id must match the file name" });
		else teams.push({ ...result.team, provenance: provenanceOf(path, join(vendorDir(), "teams", entry)) });
	}
	return { teams, findings };
}

/**
 * The role routes ekajaya.role's file contract (`~/.config/pi/roles.catalog.json`) lists, or undefined when role is
 * not installed: an optional read-only lookup, never a dependency.
 */
export function readRoleRoutes(): ReadonlyMap<string, RoleRoute> | undefined {
	const file = paths().rolesCatalog;
	if (!existsSync(file)) return undefined;
	try {
		const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
		const list = Reflect.get(parsed, "roles");
		if (!Array.isArray(list)) return undefined;
		const routes = new Map<string, RoleRoute>();
		for (const item of list) {
			if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
			const name = Reflect.get(item, "name");
			if (typeof name !== "string") continue;
			const model = Reflect.get(item, "model");
			const thinkingLevel = Reflect.get(item, "thinkingLevel");
			const fallbackModel = Reflect.get(item, "fallbackModel");
			routes.set(name, {
				name,
				...(typeof model === "string" ? { model } : {}),
				...(typeof thinkingLevel === "string" ? { thinkingLevel } : {}),
				...(typeof fallbackModel === "string" ? { fallbackModel } : {}),
				enabled: Reflect.get(item, "enabled") !== false,
			});
		}
		return routes;
	} catch {
		return undefined;
	}
}

/** Findings for an expert's or team's role: only when role's catalog is readable, so absence never nags. */
function roleFindings(
	file: string,
	role: string | undefined,
	routes: ReadonlyMap<string, RoleRoute> | undefined,
): Finding[] {
	if (role === undefined || routes === undefined) return [];
	const route = routes.get(role);
	if (route === undefined) return [{ file, level: "warning", message: `role ${role} is not defined in ekajaya.role` }];
	if (!route.enabled) return [{ file, level: "warning", message: `role ${role} is disabled in ekajaya.role` }];
	return [];
}

/** The resolved catalog: every copied persona and team, checked against each other and against role's catalog. */
export function buildCatalog(install = true): Catalog {
	if (install) installBundled();
	const folders = paths();
	const personas = readPersonas(folders.experts);
	const teams = readTeams(folders.teams);
	const routes = readRoleRoutes();
	const findings: Finding[] = [...personas.findings, ...teams.findings];

	const slugs = new Set<string>();
	for (const persona of personas.personas) {
		if (slugs.has(persona.slug))
			findings.push({ file: persona.path, level: "error", message: `duplicate slug: ${persona.slug}` });
		slugs.add(persona.slug);
		findings.push(...roleFindings(persona.path, persona.role, routes));
	}
	for (const team of teams.teams) {
		for (const member of team.members) {
			if (!slugs.has(member.expertSlug))
				findings.push({
					file: team.path,
					level: "error",
					message: `member does not resolve: ${member.expertSlug}`,
				});
		}
		findings.push(...roleFindings(team.path, team.role, routes));
	}

	const experts = personas.personas
		.slice()
		.sort((left, right) => left.division.localeCompare(right.division) || left.slug.localeCompare(right.slug));

	const counts = new Map<string, number>();
	for (const persona of experts) counts.set(persona.division, (counts.get(persona.division) ?? 0) + 1);
	const divisions = [...counts.entries()]
		.map(([id, count]) => ({ id, count }))
		.sort((left, right) => left.id.localeCompare(right.id));

	return {
		format: 2,
		generatedAt: new Date().toISOString(),
		divisions,
		experts,
		teams: teams.teams.slice().sort((left, right) => left.id.localeCompare(right.id)),
		findings,
	};
}

/** Writes the catalog artifact atomically. */
export function writeCatalog(catalog: Catalog): void {
	mkdirSync(dirname(paths().catalog), { recursive: true });
	atomicWrite(paths().catalog, `${JSON.stringify(catalog, null, "\t")}\n`);
}

/** A role as the skill names it: its name, then the model and thinking level role routes it to. */
export function roleLabel(role: string, routes: ReadonlyMap<string, RoleRoute> | undefined): string {
	const route = routes?.get(role);
	if (route === undefined) return `role: ${role}`;
	const details = [
		route.model === undefined ? undefined : `model: ${route.model}`,
		route.thinkingLevel === undefined ? undefined : `thinking: ${route.thinkingLevel}`,
		route.enabled ? undefined : "disabled in ekajaya.role",
	].filter((item): item is string => item !== undefined);
	return details.length === 0 ? `role: ${role}` : `role: ${role} → ${details.join(" · ")}`;
}

/** The index skill: every division's experts, then the teams, and how to invite either. */
export function skillText(catalog: Catalog, routes?: ReadonlyMap<string, RoleRoute>): string {
	const lines: string[] = [
		"---",
		"name: pi-roam-roster",
		`description: English roster of ${catalog.experts.length} domain experts in ${catalog.divisions.length} divisions, with ${catalog.teams.length} review teams.`,
		"---",
		"",
		"# Roster",
		"",
		"Each expert is a Markdown persona in this Pi's roster folder. Invite an expert when a question needs domain",
		"depth beyond your own knowledge, or when a different kind of model would answer it better (creative,",
		"uncensored, specialized); invite one or two, not a crowd.",
		"",
		"1. Find the expert below and open its path.",
		"2. Read the file; everything after its frontmatter is the persona prompt.",
		"3. Spawn it as a subagent: call `role_spawn_with_fallback` when the expert names a role below, with `name` set",
		"   to the expert's slug, `role` set to that role, and `task` set to the persona body, a blank line, and a",
		"   complete brief of the work — the subagent does not see this conversation. An expert with no role runs on",
		"   the default spawn: call `pi__subagents__tools__spawn` with the same `name` and `task`.",
		"4. Wait for the answer and fold it into yours, naming the expert you consulted.",
		"",
		"Roles come from the ekajaya.role plugin: the expert names the brain, the role sets the model and thinking level.",
		"The person sets roles and models; never pick a model yourself.",
		"",
		"## Experts",
		"",
	];
	for (const division of catalog.divisions) {
		lines.push(`### ${division.id}`, "");
		for (const expert of catalog.experts) {
			if (expert.division !== division.id) continue;
			const role = expert.role === undefined ? "" : ` (${roleLabel(expert.role, routes)})`;
			lines.push(`- \`${expert.slug}\` — **${expert.name}**${role}: ${oneLine(expert.description)}`);
			lines.push(`  Path: \`${expert.path}\``);
		}
		lines.push("");
	}
	lines.push("## Teams", "");
	lines.push(
		"Teams review a piece of work from several sides. Open a team's skill for its members, duties and guidance,",
	);
	lines.push("then convene the team by spawning its coordinator as a subagent:");
	lines.push("");
	lines.push(
		"- `name`: the team's id (`team-research`); `role`: the team's role when it names one; `task`: the team skill's",
	);
	lines.push("  body, a blank line, and the task. The coordinator spawns each member as above and reconciles their");
	lines.push("  findings.");
	lines.push("");
	for (const team of catalog.teams) {
		const role = team.role === undefined ? "" : ` (${roleLabel(team.role, routes)})`;
		lines.push(`- \`${team.id}\` — **${team.name}**${role}: ${oneLine(team.description)}`);
		lines.push(`  Skill: \`${teamSkillPath(team.id)}\``);
	}
	return `${lines.join("\n")}\n`;
}

/** A team's skill: who is in it, what each one does, and how to run it. */
export function teamSkillText(
	team: CatalogTeam,
	personas: readonly CatalogExpert[],
	routes?: ReadonlyMap<string, RoleRoute>,
): string {
	const bySlug = new Map(personas.map((persona) => [persona.slug, persona]));
	const lines: string[] = [
		"---",
		`name: pi-roam-roster-${team.id}`,
		`description: ${oneLine(team.description)}`,
		"---",
		"",
		team.body.trim(),
		"",
		"## Members",
		"",
	];
	for (const member of team.members) {
		const persona = bySlug.get(member.expertSlug);
		if (persona === undefined) continue;
		lines.push(`- **${persona.name}** (\`${persona.slug}\`) — ${member.duty}`);
		lines.push(`  ${member.instructions}`);
		lines.push(`  Persona: \`${persona.path}\``);
		if (persona.role !== undefined) lines.push(`  ${roleLabel(persona.role, routes)}`);
	}
	lines.push("", "## Running the team", "");
	lines.push("Read each member's persona file and spawn the member as a subagent:");
	lines.push("");
	lines.push(
		"- `name`: the member's expert slug; `role`: the member's role when it names one; `task`: that persona's body, a",
	);
	lines.push("  blank line, and the team's task plus the member's duty and instructions above.");
	lines.push("");
	lines.push(
		"Call `role_spawn_with_fallback` for a member with a role and `pi__subagents__tools__spawn` for one without.",
	);
	lines.push("", `Constraints: ${team.constraints}`, "", `Deliver: ${team.deliveryRequirements}`);
	return `${lines.join("\n")}\n`;
}

/** Writes the index and one skill per team, and removes skills this roster no longer has. */
export function writeSkills(catalog: Catalog, routes?: ReadonlyMap<string, RoleRoute>): void {
	const skill = paths().skill;
	const base = dirname(dirname(skill));
	const teamsFolder = join(base, "teams");
	mkdirSync(dirname(skill), { recursive: true });
	atomicWrite(skill, skillText(catalog, routes));
	// A SKILL.md at the plugin's own folder would hide everything below it from Pi's skill discovery.
	rmSync(join(base, "SKILL.md"), { force: true });
	mkdirSync(teamsFolder, { recursive: true });
	const wanted = new Set(catalog.teams.map((team) => team.id));
	for (const entry of readdirSync(teamsFolder)) {
		if (wanted.has(entry)) continue;
		rmSync(join(teamsFolder, entry), { recursive: true, force: true });
	}
	for (const team of catalog.teams) {
		const path = join(teamsFolder, team.id, "SKILL.md");
		mkdirSync(dirname(path), { recursive: true });
		atomicWrite(path, teamSkillText(team, catalog.experts, routes));
	}
}

/** The path of a team's skill, next to the index's folder. */
export function teamSkillPath(id: string): string {
	return join(dirname(dirname(paths().skill)), "teams", id, "SKILL.md");
}

/** Copies, validates and publishes the catalog and the skills. */
export function refresh(install = true): Catalog {
	const catalog = buildCatalog(install);
	writeCatalog(catalog);
	writeSkills(catalog, readRoleRoutes());
	return catalog;
}

/** Writes a whole file through a temporary name in its folder. */
export function atomicWrite(path: string, text: string): void {
	const temporary = `${path}.${process.pid}.tmp`;
	writeFileSync(temporary, text);
	renameSync(temporary, path);
}

/** What saving an authored expert or team answers: the written path and the refreshed catalog, or why not. */
export type SaveResult =
	| { readonly ok: true; readonly path: string; readonly catalog: Catalog }
	| { readonly ok: false; readonly errors: readonly string[] };

/** Checks a draft's file-name fields before anything touches the disk. */
function pathErrors(slug: string, what: string): string[] {
	return SLUG.test(slug) ? [] : [`${what} must be a kebab-case slug`];
}

/**
 * Authors an expert: validates the draft through the same reader the roster uses, writes
 * `experts/<division>/<slug>.md` (removing a copy under another division when the expert moved) and refreshes.
 */
export function saveExpert(draft: PersonaDraft): SaveResult {
	const errors = pathErrors(draft.slug, "slug");
	if (errors.length > 0) return { ok: false, errors };
	if (!SLUG.test(draft.division)) return { ok: false, errors: ["division must be a kebab-case slug"] };
	const target = join(paths().experts, draft.division, `${draft.slug}.md`);
	const text = personaFile(draft);
	const parsed = parseDocument(text);
	if ("error" in parsed) return { ok: false, errors: [parsed.error] };
	const checked = toPersona(parsed, { path: target, division: draft.division, slug: draft.slug });
	if ("findings" in checked) return { ok: false, errors: checked.findings.map((finding) => finding.message) };
	// An existing file of the same slug under another division is the same expert moved: remove it.
	const experts = paths().experts;
	if (existsSync(experts)) {
		for (const division of readdirSync(experts)) {
			if (division === draft.division) continue;
			const folder = join(experts, division);
			if (!statSync(folder).isDirectory()) continue;
			const previous = join(folder, `${draft.slug}.md`);
			if (existsSync(previous)) rmSync(previous, { force: true });
		}
	}
	mkdirSync(dirname(target), { recursive: true });
	atomicWrite(target, text);
	return { ok: true, path: target, catalog: refresh() };
}

/** Authors a team: validates the draft through the roster's own reader, writes `teams/<id>.md` and refreshes. */
export function saveTeam(draft: TeamDraft): SaveResult {
	const errors = pathErrors(draft.id, "id");
	if (errors.length > 0) return { ok: false, errors };
	const target = join(paths().teams, `${draft.id}.md`);
	const text = teamFile(draft);
	const parsed = parseDocument(text);
	if ("error" in parsed) return { ok: false, errors: [parsed.error] };
	const checked = toTeam(parsed, target);
	if ("findings" in checked) return { ok: false, errors: checked.findings.map((finding) => finding.message) };
	mkdirSync(dirname(target), { recursive: true });
	atomicWrite(target, text);
	return { ok: true, path: target, catalog: refresh() };
}

export type { Parsed };
