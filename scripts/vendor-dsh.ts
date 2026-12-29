// Vendors the English expert personas and the five built-in teams from a pinned dsh-agency-agents checkout into
// `vendor/`, with validation that the copy is complete, English, byte-faithful and internally consistent.
//
//   bun scripts/vendor-dsh.ts                 # write vendor/ and CREDITS.md
//   bun scripts/vendor-dsh.ts --check         # regenerate into a temporary folder and diff
//   bun scripts/vendor-dsh.ts --source <dir> --out <dir>
//
// The source default is the checkout at /tmp/dsh; DSH_SOURCE names another.

import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bodyHash, parseDocument } from "../format.ts";

const COMMIT = "176b17c82388be93497b258ee12f6ebb9f28d4f2";
const SOURCE_TAG = "dsh-agency-agents@176b17c";
const VERSION = "1.6.5";
const EXPECTED_PERSONAS = 331;
// The snapshot's README and locales name 22 divisions; every one has persona files.
const EXPECTED_DIVISIONS = 22;
const EXPECTED_TEAMS = 5;
// Upstream keeps this sentence in Chinese; this is its only translation here.
const CONSTRAINTS =
	"Analyze and review only; state clearly when evidence is insufficient; do not modify or publish without authorization.";
const TEAM_KEYS = ["product", "technical", "content", "data", "research"] as const;
const REPO = fileURLToPath(new URL("..", import.meta.url));

type TeamContent = {
	readonly name: string;
	readonly description: string;
	readonly goal: string;
	readonly tags: readonly string[];
	readonly deliveryRequirements: string;
	readonly examples: readonly string[];
	readonly assignments: readonly (readonly [string, string])[];
};

type GeneratedTeam = {
	readonly id: string;
	readonly key: string;
	readonly content: TeamContent;
	readonly members: readonly string[];
	readonly prompt: string;
};

type GeneratedPersona = {
	readonly division: string;
	readonly slug: string;
	readonly path: string;
	readonly name: string;
	readonly description: string;
	readonly body: string;
	readonly text: string;
};

async function main(): Promise<void> {
	const options = argumentsOf(process.argv.slice(2));
	const source = options.source;
	const out = options.out;
	if (!existsSync(source)) fail(`the dsh checkout is missing: ${source} (pass --source)`);
	const commit = gitHead(source);
	if (!commit.startsWith(COMMIT)) fail(`source is at ${commit}; this vendor pins ${COMMIT}`);
	process.stdout.write(`vendoring from ${source} at ${commit.slice(0, 7)}\n`);

	const prompts = await readTeamPrompts(source);
	const personas = readPersonas(source);
	const teams = readTeams(source).map((team) => ({ ...team, prompt: prompts[team.key] ?? "" }));
	for (const team of teams) if (team.prompt.trim() === "") fail(`${team.id}: empty English coordinator prompt`);
	const files = generate(source, personas, teams);
	validate(personas, teams, files);

	if (options.check) {
		const temporary = mkdtempSync(join(tmpdir(), "pi-roam-roster-vendor-"));
		try {
			writeFiles(temporary, files);
			const drift = compare(temporary, out);
			if (drift.length > 0) {
				for (const line of drift) process.stderr.write(`${line}\n`);
				fail(`vendor drift: ${drift.length} change(s); run bun scripts/vendor-dsh.ts`);
			}
			process.stdout.write("vendor is current\n");
		} finally {
			rmSync(temporary, { recursive: true, force: true });
		}
		return;
	}

	rmSync(join(out, "vendor", "personas"), { recursive: true, force: true });
	rmSync(join(out, "vendor", "teams"), { recursive: true, force: true });
	writeFiles(out, files);
	process.stdout.write(
		`wrote ${personas.length} personas in ${new Set(personas.map((persona) => persona.division)).size} divisions, ${teams.length} teams\n`,
	);
}

function argumentsOf(argv: readonly string[]): { source: string; out: string; check: boolean } {
	let source = process.env.DSH_SOURCE ?? "/tmp/dsh";
	let out = REPO;
	let check = false;
	for (let index = 0; index < argv.length; index += 1) {
		const argument = argv[index];
		if (argument === "--check") check = true;
		else if (argument === "--source") {
			const value = argv[index + 1];
			if (value === undefined) fail("--source needs a folder");
			source = value;
			index += 1;
		} else if (argument === "--out") {
			const value = argv[index + 1];
			if (value === undefined) fail("--out needs a folder");
			out = value;
			index += 1;
		} else fail(`unknown argument: ${argument}`);
	}
	return { source, out, check };
}

function gitHead(source: string): string {
	try {
		return execFileSync("git", ["-C", source, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
	} catch {
		fail(`cannot read the git HEAD of ${source}`);
	}
}

/** Reads every upstream persona, keeping its body and the English description. */
/** The English coordinator prompts, read from the pinned checkout so the team bodies are upstream text. */
async function readTeamPrompts(source: string): Promise<Record<string, string>> {
	const module = (await import(pathToFileURL(join(source, "src", "team-prompts-en.ts")).href)) as {
		TEAM_PROMPTS_EN?: Record<string, string>;
	};
	const prompts = module.TEAM_PROMPTS_EN;
	if (prompts === undefined) fail("src/team-prompts-en.ts exports no TEAM_PROMPTS_EN");
	return prompts;
}

function readPersonas(source: string): GeneratedPersona[] {
	const folder = join(source, "assets", "agency-agents");
	const personas: GeneratedPersona[] = [];
	for (const division of readdirSync(folder).sort()) {
		const divisionFolder = join(folder, division);
		if (!statSync(divisionFolder).isDirectory()) continue;
		for (const entry of readdirSync(divisionFolder).sort()) {
			if (!entry.endsWith(".md") || entry === "UPSTREAM.md") continue;
			const path = join(divisionFolder, entry);
			const slug = entry.slice(0, -".md".length);
			const upstream = readFileSync(path, "utf8");
			const parsed = parseDocument(upstream);
			if ("error" in parsed) fail(`${path}: ${parsed.error}`);
			const name = stringField(parsed.data.name, `${path}: name`);
			const description = stringField(parsed.data.descriptionEn, `${path}: descriptionEn`);
			if (/\p{Script=Han}/u.test(description)) fail(`${path}: descriptionEn holds Han characters`);
			const body = parsed.body;
			if (body.trim() === "") fail(`${path}: empty body`);
			const vibe = parsed.data.vibe === undefined ? undefined : stringField(parsed.data.vibe, `${path}: vibe`);
			const frontmatter = [
				"---",
				"format: 1",
				`slug: ${yamlString(slug)}`,
				`name: ${yamlString(name)}`,
				`description: ${yamlString(description)}`,
				`division: ${yamlString(division)}`,
				`color: ${yamlString(stringField(parsed.data.color, `${path}: color`))}`,
				`emoji: ${yamlString(stringField(parsed.data.emoji, `${path}: emoji`))}`,
				...(vibe === undefined ? [] : [`vibe: ${yamlString(vibe)}`]),
				`source: ${yamlString(SOURCE_TAG)}`,
				"---",
				"",
			].join("\n");
			personas.push({
				division,
				slug,
				path,
				name,
				description,
				body,
				text: `${frontmatter}${body}`,
			});
		}
	}
	return personas;
}

/** Reads the five built-in teams: their identity from the contract, their words from the English content. */
function readTeams(source: string): GeneratedTeam[] {
	const contract = readFileSync(join(source, "src", "team-contract.ts"), "utf8");
	const start = contract.indexOf("export const BUILTIN_TEAMS");
	if (start < 0) fail("team-contract.ts has no BUILTIN_TEAMS");
	const chunks = contract.slice(start).split("define(").slice(1);
	if (chunks.length !== EXPECTED_TEAMS) fail(`BUILTIN_TEAMS holds ${chunks.length} teams, expected 5`);

	const contentSource = readFileSync(join(source, "src", "team-content-en.ts"), "utf8");
	const contentStart = contentSource.indexOf("TEAM_CONTENT_EN");
	const brace = contentSource.indexOf("{", contentStart);
	if (contentStart < 0 || brace < 0) fail("team-content-en.ts has no TEAM_CONTENT_EN");
	const literal = parseLiteral(contentSource.slice(brace));
	if (!isRecord(literal)) fail("TEAM_CONTENT_EN is not an object");
	const content: Record<string, TeamContent> = {};
	for (const key of TEAM_KEYS) {
		content[`team-${key}`] = teamContentOf(literal[`team-${key}`], key);
	}

	const teams: GeneratedTeam[] = [];
	for (const chunk of chunks) {
		const key = /^\s*'([a-z]+)'/u.exec(chunk)?.[1];
		if (key === undefined || !(TEAM_KEYS as readonly string[]).includes(key))
			fail(`unexpected team in BUILTIN_TEAMS: ${chunk.slice(0, 40)}`);
		const members = [...chunk.matchAll(/member\(\s*'([a-z0-9-]+)'/gu)].map((match) => match[1] ?? "");
		const entry = content[`team-${key}`];
		if (entry === undefined) fail(`team-content-en.ts has no team-${key}`);
		teams.push({ id: `team-${key}`, key, content: entry, members });
	}
	return teams;
}

/** Every generated file, by path relative to the repository root. */
function generate(
	source: string,
	personas: readonly GeneratedPersona[],
	teams: readonly GeneratedTeam[],
): Map<string, string> {
	const files = new Map<string, string>();
	files.set("CREDITS.md", creditsText());
	files.set("vendor/UPSTREAM.md", upstreamText(personas, teams));
	files.set(
		"vendor/LICENSE-agency-agents",
		`${readFileSync(join(source, "assets", "agency-agents", "LICENSE"), "utf8").replace(/\n*$/u, "")}\n`,
	);
	files.set("vendor/NOTICE-dsh", `${readFileSync(join(source, "NOTICE"), "utf8").replace(/\n*$/u, "")}\n`);
	for (const persona of personas) files.set(`vendor/personas/${persona.division}/${persona.slug}.md`, persona.text);
	for (const team of teams) files.set(`vendor/teams/${team.id}.md`, teamText(team));
	const hashes: Record<string, string> = {};
	for (const persona of personas) hashes[`${persona.division}/${persona.slug}`] = bodyHash(persona.body);
	files.set(
		"vendor/manifest.json",
		`${JSON.stringify(
			{
				format: 1,
				source: SOURCE_TAG,
				commit: COMMIT,
				version: VERSION,
				counts: {
					personas: personas.length,
					divisions: new Set(personas.map((p) => p.division)).size,
					teams: teams.length,
				},
				personas: Object.fromEntries(Object.entries(hashes).sort(([left], [right]) => left.localeCompare(right))),
			},
			null,
			"\t",
		)}\n`,
	);
	return files;
}

function teamText(team: GeneratedTeam): string {
	const { content } = team;
	const frontmatter = [
		"---",
		"format: 1",
		`id: ${yamlString(team.id)}`,
		`name: ${yamlString(content.name)}`,
		`description: ${yamlString(content.description)}`,
		"tags:",
		...content.tags.map((tag) => `  - ${yamlString(tag)}`),
		`goal: ${yamlString(content.goal)}`,
		`constraints: ${yamlString(CONSTRAINTS)}`,
		`deliveryRequirements: ${yamlString(content.deliveryRequirements)}`,
		"examples:",
		...content.examples.map((example) => `  - ${yamlString(example)}`),
		"members:",
		...content.assignments.flatMap(([duty, instructions], index) => {
			const slug = team.members[index];
			if (slug === undefined) fail(`${team.id}: assignment ${index + 1} has no member`);
			return [
				`  - expertSlug: ${yamlString(slug)}`,
				`    duty: ${yamlString(duty)}`,
				`    instructions: ${yamlString(instructions)}`,
			];
		}),
		`coordinatorTemplateId: ${yamlString(team.key)}`,
		`source: ${yamlString(SOURCE_TAG)}`,
		"---",
		"",
	].join("\n");
	const body = `\n${team.prompt.trim()}\n`;
	return `${frontmatter}${body}`;
}

function upstreamText(personas: readonly GeneratedPersona[], teams: readonly GeneratedTeam[]): string {
	const divisions = new Set(personas.map((persona) => persona.division));
	return `# Upstream

This roster vendors English expert personas and five review teams from MichengAI's dsh-agency-agents.

- Source: https://github.com/MichengAI/dsh-agency-agents
- Commit: \`${COMMIT}\`
- Version: ${VERSION}
- Snapshot: ${personas.length} personas in ${divisions.size} divisions, ${teams.length} teams.

## Personas

- Every \`assets/agency-agents/<division>/<name>.md\` except \`UPSTREAM.md\` becomes
  \`vendor/personas/<division>/<name>.md\`.
- \`slug\` is the upstream file name without \`.md\`; \`name\`, \`color\`, \`emoji\` and \`vibe\` are kept as they are.
- \`description\` is the upstream \`descriptionEn\` verbatim. The upstream \`description\` is Chinese and is dropped.
- The body after the frontmatter is upstream's, byte for byte; every body hash is pinned in \`vendor/manifest.json\`.
- \`source\` records the snapshot as \`${SOURCE_TAG}\`.

## Teams

- \`vendor/teams/<id>.md\` comes from the five teams in \`src/team-contract.ts\` (\`BUILTIN_TEAMS\`), with the English
  name, description, tags, goal, examples and delivery requirements from \`src/team-content-en.ts\`.
- Members pair the contract's \`expertSlug\` order with the English content's \`assignments\` (duty, instructions).
- \`coordinatorTemplateId\` is the team's own template (\`product\`, \`technical\`, \`content\`, \`data\`, \`research\`).
- The team body is \`TEAM_PROMPTS_EN[coordinatorTemplateId]\` from \`src/team-prompts-en.ts\`, verbatim.

## The one translated string

Upstream keeps the team constraints sentence in Chinese only. This roster uses:

> ${CONSTRAINTS}

Nothing else is translated.

## Licensing

- Personas: MIT, copyright (c) 2025 AgentLand Contributors. Full text in \`vendor/LICENSE-agency-agents\`.
- dsh-agency-agents source and documentation: Apache-2.0, copyright 2026 dsh-agency-agents contributors.
- Chinese translations upstream: MIT, copyright (c) 2026 jnMetaCode, and the English originals credited to
  Michael Sitarzewski.
- \`vendor/NOTICE-dsh\` is dsh's NOTICE copied verbatim. It is in Chinese by design and is the only non-English file
  in this vendor tree; the English-only rule applies to the files generated from it.

See \`CREDITS.md\` for the credits this package ships.

## Regenerating

\`\`\`sh
bun scripts/vendor-dsh.ts            # needs the checkout at /tmp/dsh, or --source <dir>
bun scripts/vendor-dsh.ts --check    # regenerates into a temporary folder and diffs
\`\`\`

The generator checks ${EXPECTED_PERSONAS} personas, ${EXPECTED_DIVISIONS} divisions, ${EXPECTED_TEAMS} teams, an English
description on every persona, no Han character in any generated file, every team member resolving to a persona, 2 to 8
members a team, and every persona body hash against upstream.
`;
}

function creditsText(): string {
	return `# Credits

## This package

Pi Roam Roster — © 2026 Ekajaya. MIT, see \`LICENSE\`.

## Expert personas

The personas in \`vendor/personas\` come from **The Agency** by AgentLand / Michael Sitarzewski, MIT.

- https://github.com/msitarzewski/agency-agents
- Copyright (c) 2025 AgentLand Contributors

They were taken from the English snapshot in **dsh-agency-agents** (MichengAI), version ${VERSION}, Apache-2.0 for
its source and documentation:

- https://github.com/MichengAI/dsh-agency-agents

The Chinese translations of those personas in the upstream project are MIT, copyright (c) 2026 jnMetaCode:

- https://github.com/jnMetaCode/agency-agents-zh

The license and notice travel with the vendored files: \`vendor/LICENSE-agency-agents\` and \`vendor/NOTICE-dsh\`.
`;
}

/** Checks the generated copy against the corpus: counts, language, bodies, team membership. */
function validate(
	personas: readonly GeneratedPersona[],
	teams: readonly GeneratedTeam[],
	files: ReadonlyMap<string, string>,
): void {
	if (personas.length !== EXPECTED_PERSONAS)
		fail(`${personas.length} personas generated, expected ${EXPECTED_PERSONAS}`);
	const divisions = new Set(personas.map((persona) => persona.division));
	if (divisions.size !== EXPECTED_DIVISIONS)
		fail(`${divisions.size} divisions generated, expected ${EXPECTED_DIVISIONS}`);
	if (teams.length !== EXPECTED_TEAMS) fail(`${teams.length} teams generated, expected ${EXPECTED_TEAMS}`);

	const slugs = new Set<string>();
	for (const persona of personas) {
		if (slugs.has(persona.slug)) fail(`duplicate slug: ${persona.slug}`);
		slugs.add(persona.slug);
		if (persona.description.trim() === "") fail(`${persona.slug}: empty description`);
		if (/\p{Script=Han}/u.test(persona.description)) fail(`${persona.slug}: Han in description`);
		const upstream = readFileSync(persona.path, "utf8");
		const closing = upstream.indexOf("\n---\n", 3);
		if (closing < 0) fail(`${persona.path}: no closing delimiter`);
		const upstreamBody = upstream.slice(closing + "\n---\n".length);
		if (bodyHash(upstreamBody) !== bodyHash(persona.body)) fail(`${persona.slug}: body hash differs from upstream`);
		const generated = files.get(`vendor/personas/${persona.division}/${persona.slug}.md`);
		if (generated === undefined) fail(`${persona.slug}: generated file is missing`);
		if (/\p{Script=Han}/u.test(generated)) fail(`${persona.slug}: Han in the generated file`);
		const roundTrip = parseDocument(generated);
		if ("error" in roundTrip) fail(`${persona.slug}: generated frontmatter does not parse: ${roundTrip.error}`);
		if (bodyHash(roundTrip.body) !== bodyHash(upstreamBody))
			fail(`${persona.slug}: generated body hash differs from upstream`);
		if (roundTrip.data.description !== persona.description)
			fail(`${persona.slug}: generated description does not read back`);
	}

	for (const team of teams) {
		const { content } = team;
		if (content.assignments.length !== team.members.length)
			fail(`${team.id}: ${content.assignments.length} assignments for ${team.members.length} members`);
		if (team.members.length < 2 || team.members.length > 8)
			fail(`${team.id}: ${team.members.length} members, expected 2 to 8`);
		for (const member of team.members) {
			if (!slugs.has(member)) fail(`${team.id}: member does not resolve: ${member}`);
		}
		const generated = files.get(`vendor/teams/${team.id}.md`);
		if (generated === undefined) fail(`${team.id}: generated file is missing`);
		if (/\p{Script=Han}/u.test(generated)) fail(`${team.id}: Han in the generated file`);
		const roundTrip = parseDocument(generated);
		if ("error" in roundTrip) fail(`${team.id}: generated frontmatter does not parse: ${roundTrip.error}`);
		if (roundTrip.data.constraints !== CONSTRAINTS) fail(`${team.id}: constraints changed`);
		if (bodyHash(roundTrip.body) !== bodyHash(`\n${team.prompt.trim()}\n`))
			fail(`${team.id}: body is not the upstream English coordinator prompt`);
		const members = roundTrip.data.members;
		if (!Array.isArray(members) || members.length !== team.members.length)
			fail(`${team.id}: members do not read back`);
	}

	for (const [path, text] of files) {
		if (path === "vendor/NOTICE-dsh") continue;
		if (/\p{Script=Han}/u.test(text)) fail(`${path}: Han in a generated file`);
	}
	const expected = new Set([
		...personas.map((persona) => `vendor/personas/${persona.division}/${persona.slug}.md`),
		...teams.map((team) => `vendor/teams/${team.id}.md`),
	]);
	if (files.size !== expected.size + 5)
		fail(`unexpected generated file count: ${files.size} (expected ${expected.size + 5})`);
}

function writeFiles(root: string, files: ReadonlyMap<string, string>): void {
	for (const [path, text] of files) {
		const target = join(root, path);
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, text);
	}
}

/** Every file under `root` by its relative path. */
function walk(root: string, prefix = ""): Map<string, Buffer> {
	const result = new Map<string, Buffer>();
	if (!existsSync(root)) return result;
	for (const entry of readdirSync(root)) {
		const path = join(root, entry);
		const key = prefix === "" ? entry : `${prefix}/${entry}`;
		if (statSync(path).isDirectory()) {
			for (const [inner, content] of walk(path, key)) result.set(inner, content);
		} else result.set(key, readFileSync(path));
	}
	return result;
}

/** Compares a generated tree with the checked-in one; names each missing, extra or changed file. */
function compare(generatedRoot: string, checkout: string): string[] {
	const drift: string[] = [];
	const expected = walk(join(generatedRoot, "vendor"), "");
	const actual = walk(join(checkout, "vendor"), "");
	const credits = readFileSync(join(generatedRoot, "CREDITS.md"));
	const currentCredits = existsSync(join(checkout, "CREDITS.md"))
		? readFileSync(join(checkout, "CREDITS.md"))
		: undefined;
	if (currentCredits === undefined || !currentCredits.equals(credits)) drift.push("CREDITS.md differs");
	for (const [path, content] of expected) {
		const current = actual.get(path);
		if (current === undefined) drift.push(`vendor/${path} is missing`);
		else if (!current.equals(content)) drift.push(`vendor/${path} differs`);
	}
	for (const path of actual.keys()) if (!expected.has(path)) drift.push(`vendor/${path} is extra`);
	return drift.sort();
}

/** Parses the object-literal subset of the upstream English content module. */
function parseLiteral(text: string): unknown {
	let index = 0;
	const whitespace = () => {
		while (index < text.length && /\s/u.test(text[index] ?? "")) index += 1;
	};
	const value = (): unknown => {
		whitespace();
		const character = text[index];
		if (character === "{") return objectValue();
		if (character === "[") return arrayValue();
		if (character === "'" || character === '"') return stringValue(character);
		const rest = text.slice(index);
		const number = /^-?\d+(?:\.\d+)?/u.exec(rest)?.[0];
		if (number !== undefined) {
			index += number.length;
			return Number(number);
		}
		for (const word of ["true", "false", "null"]) {
			if (rest.startsWith(word)) {
				index += word.length;
				return word === "null" ? null : word === "true";
			}
		}
		throw new Error(`unexpected literal at ${index}: ${rest.slice(0, 20)}`);
	};
	const objectValue = (): Record<string, unknown> => {
		index += 1;
		const result: Record<string, unknown> = {};
		for (;;) {
			whitespace();
			if (text[index] === "}") {
				index += 1;
				return result;
			}
			const key = text[index] === "'" || text[index] === '"' ? stringValue(text[index] ?? "'") : identifier();
			whitespace();
			if (text[index] !== ":") throw new Error(`expected : at ${index}`);
			index += 1;
			result[key] = value();
			whitespace();
			if (text[index] === ",") index += 1;
		}
	};
	const identifier = (): string => {
		const match = /^[A-Za-z_$][A-Za-z0-9_$]*/u.exec(text.slice(index));
		if (match === null) throw new Error(`expected a key at ${index}`);
		index += match[0].length;
		return match[0];
	};
	const arrayValue = (): unknown[] => {
		index += 1;
		const result: unknown[] = [];
		for (;;) {
			whitespace();
			if (text[index] === "]") {
				index += 1;
				return result;
			}
			result.push(value());
			whitespace();
			if (text[index] === ",") index += 1;
		}
	};
	const stringValue = (quote: string): string => {
		index += 1;
		let result = "";
		while (index < text.length && text[index] !== quote) {
			if (text[index] === "\\") {
				index += 1;
				const escaped = text[index] ?? "";
				result += escaped === "n" ? "\n" : escaped;
				index += 1;
			} else {
				result += text[index] ?? "";
				index += 1;
			}
		}
		index += 1;
		return result;
	};
	return value();
}

function yamlString(value: string): string {
	const safe =
		/^[A-Za-z0-9][A-Za-z0-9 ._(),/&+@%'-]*$/u.test(value) &&
		!/^(?:true|false|null|yes|no|on|off)$/iu.test(value) &&
		!/^-?\d+(?:\.\d+)?$/u.test(value);
	return safe ? value : JSON.stringify(value);
}

function stringField(value: unknown, where: string): string {
	if (typeof value !== "string" || value.trim() === "") fail(`${where} must be a non-empty string`);
	return value.trim();
}

function fail(message: string): never {
	process.stderr.write(`vendor-dsh: ${message}\n`);
	process.exit(1);
}

/** Guards one team's English content from the pinned source. */
function teamContentOf(value: unknown, key: string): TeamContent {
	if (!isRecord(value)) fail(`TEAM_CONTENT_EN has no usable team-${key}`);
	const strings = (field: unknown, name: string): string[] => {
		if (!Array.isArray(field) || field.some((item) => typeof item !== "string"))
			fail(`team-${key}: ${name} must be a list of strings`);
		return field as string[];
	};
	const assignments = value.assignments;
	if (
		!Array.isArray(assignments) ||
		assignments.some(
			(item) => !Array.isArray(item) || item.length !== 2 || item.some((part) => typeof part !== "string"),
		)
	)
		fail(`team-${key}: assignments must be pairs of strings`);
	return {
		name: stringField(value.name, `team-${key}: name`),
		description: stringField(value.description, `team-${key}: description`),
		goal: stringField(value.goal, `team-${key}: goal`),
		tags: strings(value.tags, "tags"),
		deliveryRequirements: stringField(value.deliveryRequirements, `team-${key}: deliveryRequirements`),
		examples: strings(value.examples, "examples"),
		assignments: assignments as [string, string][],
	};
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

await main();
