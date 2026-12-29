// Frontmatter documents and the two records the roster keeps: an expert persona and a team. The parser reads the
// subset of YAML the vendored files use (scalars, flow arrays, block lists, block maps, folded scalars) so the roster
// needs no runtime dependency. Validation is separate from parsing: a file that parses may still be unusable.

import { createHash } from "node:crypto";

export type Finding = {
	readonly file: string;
	readonly level: "error" | "warning";
	readonly message: string;
};

export type Parsed = {
	readonly data: Record<string, unknown>;
	readonly body: string;
};

export type Persona = {
	readonly format: 1;
	readonly slug: string;
	readonly name: string;
	readonly description: string;
	readonly division: string;
	readonly color?: string;
	readonly emoji?: string;
	readonly vibe?: string;
	readonly source: string;
	readonly path: string;
};

export type TeamMember = {
	readonly expertSlug: string;
	readonly duty: string;
	readonly instructions: string;
};

export type Team = {
	readonly format: 1;
	readonly id: string;
	readonly name: string;
	readonly description: string;
	readonly tags: readonly string[];
	readonly goal: string;
	readonly constraints: string;
	readonly deliveryRequirements: string;
	readonly examples: readonly string[];
	readonly members: readonly TeamMember[];
	readonly coordinatorTemplateId: string;
	readonly source: string;
	readonly path: string;
	readonly body: string;
};

/** The slug rule every file name follows: lowercase words joined by single dashes. */
export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const TEAM_ID = /^team-[a-z]+$/u;

/** Whether a string holds a Han character; the roster carries none outside the verbatim NOTICE. */
export function hasHan(text: string): boolean {
	return /\p{Script=Han}/u.test(text);
}

/** The SHA-256 of a body, in hex: the vendor manifest pins each persona body with it. */
export function bodyHash(body: string): string {
	return createHash("sha256").update(body, "utf8").digest("hex");
}

/** Splits a Markdown document into its frontmatter data and its body, byte for byte. */
export function parseDocument(text: string): Parsed | { error: string } {
	const lines = text.split("\n");
	if ((lines[0] ?? "").trimEnd() !== "---") return { error: "frontmatter must start with ---" };
	let end = -1;
	for (let index = 1; index < lines.length; index += 1) {
		if ((lines[index] ?? "").trimEnd() === "---") {
			end = index;
			break;
		}
	}
	if (end < 0) return { error: "frontmatter is not closed with ---" };
	try {
		const data = parseBlock(lines.slice(1, end).map((line) => line.replace(/\r$/u, "")));
		return { data, body: lines.slice(end + 1).join("\n") };
	} catch (reason) {
		return { error: reason instanceof Error ? reason.message : String(reason) };
	}
}

/** An expert persona from parsed frontmatter; findings instead when the document is not usable. */
export function toPersona(
	parsed: Parsed,
	where: { readonly path: string; readonly division: string; readonly slug: string },
): { persona: Persona } | { findings: Finding[] } {
	const { data } = parsed;
	const findings: Finding[] = [];
	const fail = (message: string) => findings.push({ file: where.path, level: "error", message });

	if (String(data.format ?? "") !== "1") fail("format must be 1");
	if (data.slug !== where.slug) fail(`slug must match the file name (${where.slug})`);
	if (data.division !== where.division) fail(`division must match the folder (${where.division})`);
	const name = text(data.name);
	if (name === undefined) fail("name is required");
	const description = text(data.description);
	if (description === undefined) fail("description is required");
	else if (hasHan(description)) fail("description must be English");
	if (text(data.source) === undefined) fail("source is required");
	if (parsed.body.trim() === "") fail("body is required");
	for (const key of ["color", "emoji", "vibe"] as const) {
		if (data[key] !== undefined && text(data[key]) === undefined) fail(`${key} must be a string`);
	}
	if (findings.length > 0 || name === undefined || description === undefined) return { findings };
	const color = text(data.color);
	const emoji = text(data.emoji);
	const vibe = text(data.vibe);
	return {
		persona: {
			format: 1,
			slug: where.slug,
			name,
			description,
			division: where.division,
			...(color === undefined ? {} : { color }),
			...(emoji === undefined ? {} : { emoji }),
			...(vibe === undefined ? {} : { vibe }),
			source: text(data.source) ?? "",
			path: where.path,
		},
	};
}

/** A team from parsed frontmatter; findings instead when the document is not usable. */
export function toTeam(parsed: Parsed, path: string): { team: Team } | { findings: Finding[] } {
	const { data } = parsed;
	const findings: Finding[] = [];
	const fail = (message: string) => findings.push({ file: path, level: "error", message });

	if (String(data.format ?? "") !== "1") fail("format must be 1");
	const id = text(data.id);
	if (id === undefined || !TEAM_ID.test(id)) fail("id must read team-<word>");
	const name = text(data.name);
	if (name === undefined) fail("name is required");
	const description = text(data.description);
	if (description === undefined) fail("description is required");
	else if (hasHan(description)) fail("description must be English");
	const goal = text(data.goal);
	if (goal === undefined) fail("goal is required");
	const constraints = text(data.constraints);
	if (constraints === undefined) fail("constraints is required");
	const deliveryRequirements = text(data.deliveryRequirements);
	if (deliveryRequirements === undefined) fail("deliveryRequirements is required");
	const coordinatorTemplateId = text(data.coordinatorTemplateId);
	if (coordinatorTemplateId === undefined) fail("coordinatorTemplateId is required");
	if (text(data.source) === undefined) fail("source is required");

	const tags = strings(data.tags);
	if (tags === undefined || tags.length === 0 || tags.length > 3) fail("tags must hold 1 to 3 strings");
	const examples = strings(data.examples);
	if (examples === undefined || examples.length === 0 || examples.length > 3)
		fail("examples must hold 1 to 3 strings");

	const members: TeamMember[] = [];
	const list = Array.isArray(data.members) ? data.members : undefined;
	if (list === undefined) fail("members must be a list");
	else {
		for (const item of list) {
			const member = record(item);
			const expertSlug = member === undefined ? undefined : text(member.expertSlug);
			const duty = member === undefined ? undefined : text(member.duty);
			const instructions = member === undefined ? undefined : text(member.instructions);
			if (expertSlug === undefined || !SLUG.test(expertSlug)) fail("each member needs an expertSlug");
			else if (duty === undefined) fail(`member ${expertSlug} needs a duty`);
			else if (instructions === undefined) fail(`member ${expertSlug} needs instructions`);
			else {
				if (hasHan(duty) || hasHan(instructions)) fail(`member ${expertSlug} must be English`);
				members.push({ expertSlug, duty, instructions });
			}
		}
	}
	if (members.length < 2 || members.length > 8) fail("a team has 2 to 8 members");
	if (new Set(members.map((member) => member.expertSlug)).size !== members.length) fail("member slugs must be unique");

	if (
		findings.length > 0 ||
		id === undefined ||
		name === undefined ||
		description === undefined ||
		goal === undefined ||
		constraints === undefined ||
		deliveryRequirements === undefined ||
		coordinatorTemplateId === undefined ||
		tags === undefined ||
		examples === undefined
	)
		return { findings };
	return {
		team: {
			format: 1,
			id,
			name,
			description,
			tags,
			goal,
			constraints,
			deliveryRequirements,
			examples,
			members,
			coordinatorTemplateId,
			source: text(data.source) ?? "",
			path,
			body: parsed.body,
		},
	};
}

/** Collapses whitespace, for a one-line skill entry. */
export function oneLine(text: string): string {
	return text.replace(/\s+/gu, " ").trim();
}

function text(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed === "" ? undefined : trimmed;
}

function strings(value: unknown): string[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const result: string[] = [];
	for (const item of value) {
		const entry = text(item);
		if (entry === undefined) return undefined;
		result.push(entry);
	}
	return result;
}

function record(value: unknown): Record<string, unknown> | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

type YamlValue = string | YamlValue[] | { [key: string]: YamlValue };

/** The top-level `key: value` lines of a frontmatter block, with nested blocks and folded scalars. */
function parseBlock(lines: readonly string[]): Record<string, YamlValue> {
	const result: Record<string, YamlValue> = {};
	let index = 0;
	while (index < lines.length) {
		const line = lines[index] ?? "";
		index += 1;
		if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
		if (line.startsWith(" ") || line.startsWith("\t")) throw new Error(`unexpected indentation: ${line}`);
		const pair = keyValue(line);
		if (pair === undefined) throw new Error(`expected key: value, got: ${line}`);
		const [key, raw] = pair;
		if (raw !== "") {
			const followed = continuation(lines, index);
			index = followed.next;
			result[key] = followed.lines.length === 0 ? value(raw) : fold([raw, ...followed.lines]);
			continue;
		}
		const block = indented(lines, index);
		index = block.next;
		if (block.lines.length === 0) {
			result[key] = "";
			continue;
		}
		const first = block.lines.find((entry) => entry.trim() !== "") ?? "";
		result[key] = first.trimStart().startsWith("-") ? parseList(block.lines) : fold(block.lines);
	}
	return result;
}

/** The indented lines starting at `index`, skipping blank lines before the block but keeping them inside. */
function indented(lines: readonly string[], index: number): { lines: string[]; next: number } {
	let start = index;
	while (start < lines.length && (lines[start] ?? "").trim() === "") start += 1;
	if (start >= lines.length) return { lines: [], next: index };
	if (!(lines[start] ?? "").startsWith(" ") && !(lines[start] ?? "").startsWith("\t"))
		return { lines: [], next: index };
	const result: string[] = [];
	let cursor = start;
	while (cursor < lines.length) {
		const line = lines[cursor] ?? "";
		if (line.trim() !== "" && !line.startsWith(" ") && !line.startsWith("\t")) break;
		result.push(line);
		cursor += 1;
	}
	return { lines: result, next: cursor };
}

/** The indented lines directly after a scalar, which YAML folds into it. */
function continuation(lines: readonly string[], index: number): { lines: string[]; next: number } {
	const result: string[] = [];
	let cursor = index;
	while (cursor < lines.length) {
		const line = lines[cursor] ?? "";
		if (line.trim() === "") break;
		if (!line.startsWith(" ") && !line.startsWith("\t")) break;
		result.push(line);
		cursor += 1;
	}
	return { lines: result, next: cursor };
}

function parseList(lines: readonly string[]): YamlValue[] {
	const result: YamlValue[] = [];
	let index = 0;
	while (index < lines.length) {
		const line = lines[index] ?? "";
		index += 1;
		if (line.trim() === "") continue;
		const indent = line.length - line.trimStart().length;
		const trimmed = line.trimStart();
		if (!trimmed.startsWith("-")) throw new Error(`expected a list item, got: ${line}`);
		const rest = trimmed.slice(1).trim();
		if (rest === "") throw new Error(`an empty list item: ${line}`);
		const pair = keyValue(rest);
		if (pair === undefined) {
			result.push(value(rest));
			continue;
		}
		const item: Record<string, YamlValue> = { [pair[0]]: value(pair[1]) };
		while (index < lines.length) {
			const next = lines[index] ?? "";
			const nextIndent = next.length - next.trimStart().length;
			const nextTrimmed = next.trimStart();
			if (next.trim() === "") {
				index += 1;
				continue;
			}
			if (nextIndent <= indent) break;
			const nested = keyValue(nextTrimmed);
			if (nested === undefined) throw new Error(`expected key: value in a list item, got: ${next}`);
			item[nested[0]] = value(nested[1]);
			index += 1;
		}
		result.push(item);
	}
	return result;
}

function keyValue(line: string): [string, string] | undefined {
	const colon = line.indexOf(":");
	if (colon <= 0) return undefined;
	const key = line.slice(0, colon).trim();
	if (!/^[A-Za-z0-9_.-]+$/u.test(key)) return undefined;
	return [key, line.slice(colon + 1).trim()];
}

/** A scalar, or a flow sequence `[a, b]` read as a list. */
function value(raw: string): YamlValue {
	const trimmed = raw.trim();
	if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
		const inner = trimmed.slice(1, -1).trim();
		if (inner === "") return [];
		return splitFlow(inner).map((item) => value(item));
	}
	return scalar(trimmed);
}

/** Splits a flow sequence's items at commas outside quotes. */
function splitFlow(inner: string): string[] {
	const result: string[] = [];
	let current = "";
	let quote: string | undefined;
	for (const character of inner) {
		if (quote !== undefined) {
			current += character;
			if (character === quote) quote = undefined;
			continue;
		}
		if (character === '"' || character === "'") {
			quote = character;
			current += character;
			continue;
		}
		if (character === ",") {
			result.push(current.trim());
			current = "";
			continue;
		}
		current += character;
	}
	result.push(current.trim());
	return result.filter((item) => item !== "");
}

function scalar(value: string): string {
	if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
		try {
			const parsed: unknown = JSON.parse(value);
			if (typeof parsed === "string") return parsed;
		} catch {
			throw new Error(`unreadable quoted value: ${value}`);
		}
	}
	if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
		return value.slice(1, -1).replace(/''/gu, "'");
	}
	return value;
}

/** Folds lines the way YAML's block scalars do: a newline becomes a space, a blank line a newline. */
function fold(lines: readonly string[]): string {
	let result = "";
	for (const line of lines) {
		const text = line.trim();
		if (text === "") {
			result += "\n";
			continue;
		}
		result = result === "" || result.endsWith("\n") ? result + text : `${result} ${text}`;
	}
	return result;
}
