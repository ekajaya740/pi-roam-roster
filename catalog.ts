// The roster at runtime: the bundled personas and teams are copied into the person's Pi folder, read back and
// validated, the resolved catalog is written atomically, and the skills an agent reads are written beside it. Files
// are the source of truth: editing a copied persona changes what the catalog and the skills say.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pluginFile } from "@earendil-works/chord/plugins";
import { type Finding, oneLine, type Persona, parseDocument, type Team, toPersona, toTeam } from "./format.ts";

/** The bundled files this plugin ships: the source of every copy under the person's Pi folder. */
export function vendorDir(): string {
	return process.env.PI_ROAM_ROSTER_VENDOR ?? pluginFile("vendor");
}

export type Division = { readonly id: string; readonly count: number };

export type CatalogExpert = Persona & {
	readonly model?: string;
	/** The model to retry with if the expert's configured model is unavailable. */
	readonly fallbackModel?: string;
};

/** `roster.json`'s retry block, shaped like omp's `retry.modelFallback` and `retry.fallbackChains`. */
export type RetrySettings = {
	readonly modelFallback?: boolean;
	readonly fallbackChains?: Readonly<Record<string, readonly string[]>>;
};

export type CatalogTeam = Team;

export type Catalog = {
	readonly format: 1;
	readonly generatedAt: string;
	readonly divisions: readonly Division[];
	readonly experts: readonly CatalogExpert[];
	readonly teams: readonly CatalogTeam[];
	readonly findings: readonly Finding[];
};

/** Where the roster keeps its files: the person's Pi folder, overridable for tests. */
export function paths(): {
	readonly root: string;
	readonly experts: string;
	readonly teams: string;
	readonly catalog: string;
	readonly settings: string;
	readonly skill: string;
} {
	const home = homedir();
	const root = process.env.PI_ROAM_ROSTER_DIR ?? join(home, ".config", "pi", "roster");
	const catalogFolder = process.env.ROSTER_CATALOG_DIR;
	return {
		root,
		experts: join(root, "experts"),
		teams: join(root, "teams"),
		catalog: catalogFolder === undefined ? join(root, "catalog.json") : join(catalogFolder, "catalog.json"),
		settings: process.env.ROSTER_SETTINGS ?? join(home, ".config", "pi", "roster.json"),
		skill: process.env.ROSTER_SKILL ?? join(home, ".config", "pi", "skills", "pi-roam-roster", "roster", "SKILL.md"),
	};
}

/** Copies the bundled personas and teams into the managed folders, writing only what differs. */
export function installBundled(): void {
	const target = paths();
	syncTree(join(vendorDir(), "personas"), target.experts);
	syncTree(join(vendorDir(), "teams"), target.teams);
}

/** Reads and validates the copied personas, grouped one folder per division. */
function readPersonas(directory: string): { personas: Persona[]; findings: Finding[] } {
	const personas: Persona[] = [];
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
			else personas.push(result.persona);
		}
	}
	return { personas, findings };
}

/** Reads and validates the copied teams. */
function readTeams(directory: string): { teams: Team[]; findings: Finding[] } {
	const teams: Team[] = [];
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
		else teams.push(result.team);
	}
	return { teams, findings };
}

/** Settings from `~/.config/pi/roster.json`: per-expert models and the optional retry block. */
function modelOverrides(): { models: Record<string, string>; retry: RetrySettings; findings: Finding[] } {
	const models: Record<string, string> = {};
	const retry: RetrySettings = {};
	const findings: Finding[] = [];
	const settings = paths().settings;
	if (!existsSync(settings)) return { models, retry, findings };
	let parsed: unknown;
	try {
		parsed = JSON.parse(readFileSync(settings, "utf8"));
	} catch (reason) {
		findings.push({ file: settings, level: "error", message: `unreadable settings: ${String(reason)}` });
		return { models, retry, findings };
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return { models, retry, findings };
	const raw = Reflect.get(parsed, "models");
	if (raw !== undefined) {
		if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
			findings.push({ file: settings, level: "error", message: "models must be an object of slug to model" });
		} else {
			for (const [slug, value] of Object.entries(raw)) {
				if (typeof value === "string" && value.trim() !== "") models[slug] = value.trim();
				else findings.push({ file: settings, level: "error", message: `model for ${slug} must be a string` });
			}
		}
	}
	const rawRetry = Reflect.get(parsed, "retry");
	if (rawRetry !== undefined) {
		if (typeof rawRetry !== "object" || rawRetry === null || Array.isArray(rawRetry)) {
			findings.push({ file: settings, level: "error", message: "retry must be an object" });
		} else {
			const modelFallback = Reflect.get(rawRetry, "modelFallback");
			if (modelFallback !== undefined && typeof modelFallback !== "boolean")
				findings.push({ file: settings, level: "error", message: "retry.modelFallback must be a boolean" });
			const fallbackChains: Record<string, string[]> = {};
			const rawChains = Reflect.get(rawRetry, "fallbackChains");
			if (rawChains !== undefined) {
				if (typeof rawChains !== "object" || rawChains === null || Array.isArray(rawChains)) {
					findings.push({ file: settings, level: "error", message: "retry.fallbackChains must be an object" });
				} else {
					for (const [key, chain] of Object.entries(rawChains)) {
						if (
							key.trim() === "" ||
							!Array.isArray(chain) ||
							chain.some((model) => typeof model !== "string" || !model.includes("/"))
						) {
							findings.push({
								file: settings,
								level: "error",
								message: `retry.fallbackChains.${key} must be a list of provider/model or provider/* selectors`,
							});
							continue;
						}
						fallbackChains[key] = chain as string[];
					}
				}
			}
			Object.assign(retry, {
				modelFallback: typeof modelFallback === "boolean" ? modelFallback : undefined,
				fallbackChains,
			});
		}
	}
	return { models, retry, findings };
}

/** The first usable fallback for an expert: its slug first, then its model's provider wildcard. */
export function fallbackFor(retry: RetrySettings, slug: string, model: string | undefined): string | undefined {
	if (retry.modelFallback !== true || model === undefined) return undefined;
	const chains = retry.fallbackChains;
	if (chains === undefined) return undefined;
	const provider = model.split("/", 1)[0];
	const candidates = chains[slug] ?? (provider === undefined ? undefined : chains[`${provider}/*`]);
	if (!Array.isArray(candidates)) return undefined;
	const modelId = model.slice(model.indexOf("/") + 1);
	for (const candidate of candidates) {
		const target = candidate.slice(0, candidate.indexOf("/"));
		const resolved = candidate.endsWith("/*") ? `${target}/${modelId}` : candidate;
		if (resolved !== model) return resolved;
	}
	return undefined;
}

/** The resolved catalog: every copied persona and team, checked against each other. */
export function buildCatalog(install = true): Catalog {
	if (install) installBundled();
	const folders = paths();
	const personas = readPersonas(folders.experts);
	const teams = readTeams(folders.teams);
	const overrides = modelOverrides();
	const findings = [...personas.findings, ...teams.findings, ...overrides.findings];

	const slugs = new Set<string>();
	for (const persona of personas.personas) {
		if (slugs.has(persona.slug))
			findings.push({ file: persona.path, level: "error", message: `duplicate slug: ${persona.slug}` });
		slugs.add(persona.slug);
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
	}

	const experts = personas.personas
		.slice()
		.sort((left, right) => left.division.localeCompare(right.division) || left.slug.localeCompare(right.slug))
		.map((persona) => {
			const model = overrides.models[persona.slug];
			const fallbackModel = fallbackFor(overrides.retry, persona.slug, model);
			if (model === undefined) return persona;
			return { ...persona, model, ...(fallbackModel === undefined ? {} : { fallbackModel }) };
		});

	const counts = new Map<string, number>();
	for (const persona of experts) counts.set(persona.division, (counts.get(persona.division) ?? 0) + 1);
	const divisions = [...counts.entries()]
		.map(([id, count]) => ({ id, count }))
		.sort((left, right) => left.id.localeCompare(right.id));

	return {
		format: 1,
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

/** The index skill: every division's experts on one line each, then the teams and how to spawn one. */
export function skillText(catalog: Catalog): string {
	const lines: string[] = [
		"---",
		"name: pi-roam-roster",
		`description: English roster of ${catalog.experts.length} domain experts in ${catalog.divisions.length} divisions, with ${catalog.teams.length} review teams.`,
		"---",
		"",
		"# Roster",
		"",
		"Each expert is a Markdown persona in this Pi's roster folder. Read the persona file, then spawn it natively:",
		"",
		"1. Find the expert below and open its path.",
		"2. Read the file; everything after its frontmatter is the persona prompt.",
		"3. Call `pi__subagents__tools__spawn` with `task` set to the persona body, a blank line, and the task you",
		"   want done. The persona body is the role; the task is the work.",
		"",
		"Model overrides are optional: `~/.config/pi/roster.json` may hold",
		'`{ "models": { "<slug>": "provider/model" } }` to give one expert another model.',
		"A `retry` block may set `modelFallback` and `fallbackChains` like omp; an expert with a",
		"fallback line below can be retried once with that model if Pi rejects the primary one.",
		"",
		"## Experts",
		"",
	];
	for (const division of catalog.divisions) {
		lines.push(`### ${division.id}`, "");
		for (const expert of catalog.experts) {
			if (expert.division !== division.id) continue;
			const model =
				expert.model === undefined
					? ""
					: ` (model: ${expert.model}${expert.fallbackModel === undefined ? "" : `; fallback: ${expert.fallbackModel}`})`;
			lines.push(`- \`${expert.slug}\` — **${expert.name}**${model}: ${oneLine(expert.description)}`);
			lines.push(`  Path: \`${expert.path}\``);
		}
		lines.push("");
	}
	lines.push("## Teams", "");
	lines.push(
		"Teams review a piece of work from several sides. Open a team's skill for its members, duties and guidance,",
	);
	lines.push("then spawn each member as above and reconcile their findings yourself.");
	lines.push("");
	for (const team of catalog.teams) {
		lines.push(`- \`${team.id}\` — **${team.name}**: ${oneLine(team.description)}`);
		lines.push(`  Skill: \`${teamSkillPath(team.id)}\``);
	}
	return `${lines.join("\n")}\n`;
}

/** A team's skill: who is in it, what each one does, and how to run it. */
export function teamSkillText(team: CatalogTeam, personas: readonly CatalogExpert[]): string {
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
		if (persona.model !== undefined)
			lines.push(
				`  Model: \`${persona.model}\`${persona.fallbackModel === undefined ? "" : `; fallback: \`${persona.fallbackModel}\``}`,
			);
	}
	lines.push("", "## Running the team", "");
	lines.push(
		"Read each member's persona file and call `pi__subagents__tools__spawn` with `task` set to that persona's body,",
	);
	lines.push(
		"a blank line, and the team's task plus the member's duty and instructions above. A member with a fallback calls",
	);
	lines.push("`roster_spawn_with_fallback` with model and fallbackModel instead, so the retry is automatic.");
	lines.push("", `Constraints: ${team.constraints}`, "", `Deliver: ${team.deliveryRequirements}`);
	return `${lines.join("\n")}\n`;
}

/** Writes the index and one skill per team, and removes skills this roster no longer has. */
export function writeSkills(catalog: Catalog): void {
	const skill = paths().skill;
	const base = dirname(dirname(skill));
	const teamsFolder = join(base, "teams");
	mkdirSync(dirname(skill), { recursive: true });
	atomicWrite(skill, skillText(catalog));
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
		atomicWrite(path, teamSkillText(team, catalog.experts));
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
	writeSkills(catalog);
	return catalog;
}

/** Writes a whole file through a temporary name in its folder. */
export function atomicWrite(path: string, text: string): void {
	const temporary = `${path}.${process.pid}.tmp`;
	writeFileSync(temporary, text);
	renameSync(temporary, path);
}

/** Copies a tree of Markdown files, writing only what differs and removing files the bundle no longer has. */
function syncTree(source: string, target: string): void {
	if (!existsSync(source)) return;
	mkdirSync(target, { recursive: true });
	const wanted = new Set(readdirSync(source));
	for (const entry of wanted) {
		const from = join(source, entry);
		const to = join(target, entry);
		if (statSync(from).isDirectory()) syncTree(from, to);
		else if (entry.endsWith(".md") && !sameFile(from, to)) writeFileSync(to, readFileSync(from));
	}
	for (const entry of readdirSync(target)) {
		if (wanted.has(entry)) continue;
		const path = join(target, entry);
		if (entry.endsWith(".md") || statSync(path).isDirectory()) rmSync(path, { recursive: true, force: true });
	}
}

function sameFile(left: string, right: string): boolean {
	if (!existsSync(right)) return false;
	try {
		return readFileSync(left).equals(readFileSync(right));
	} catch {
		return false;
	}
}
