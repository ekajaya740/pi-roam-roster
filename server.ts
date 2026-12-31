// The roster on the server: at start the bundled personas and teams are copied into the person's Pi folder, read back
// and validated, and the catalog and skills are written. Changes to those files rebuild them. The page reads the
// resolved catalog from a public route and authors experts and teams through two write routes.

import { existsSync, readFileSync, watch } from "node:fs";
import { join } from "node:path";
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { Http } from "@earendil-works/pi-roam/v1/server";
import { type Catalog, paths, refresh, saveExpert, saveTeam } from "./catalog.ts";
import { CATALOG_PATH, EXPERT_PATH, TEAM_PATH } from "./contract.ts";
import {
	type PersonaDraft,
	parseDocument,
	SLUG,
	type TeamDraft,
	type TeamMember,
	toPersona,
	toTeam,
} from "./format.ts";
import { rosterPlugin } from "./plugin.ts";

/** JSON as the route types it: mutable arrays, which the catalog's readonly shape does not satisfy. */
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

let latest: Catalog | undefined;

/** The catalog of this start, built on first use; a failed start leaves the route to try again. */
function current(): Catalog {
	latest ??= refresh();
	return latest;
}

export default defineFacet((host) => {
	try {
		current();
	} catch (error) {
		console.error("pi-roam-roster: start failed", error);
	}
	watchRoster();
	contribute(host, rosterPlugin.id("routes"), (self) => {
		self.contribute(Http, {
			routes: {
				[`GET ${CATALOG_PATH}`]: {
					public: true,
					handler: async () => {
						// Plain data the catalog built from files: the route's JSON type is a structural view of it.
						const value = current() as unknown as Json;
						return { kind: "json", value };
					},
				},
				[`GET ${EXPERT_PATH}`]: {
					public: true,
					handler: async (request) => readExpert(request.query),
				},
				[`POST ${EXPERT_PATH}`]: {
					public: true,
					handler: async (request) => saveRoute(request, "expert"),
				},
				[`GET ${TEAM_PATH}`]: {
					public: true,
					handler: async (request) => readTeam(request.query),
				},
				[`POST ${TEAM_PATH}`]: {
					public: true,
					handler: async (request) => saveRoute(request, "team"),
				},
			},
		});
	});
});

/**
 * A public write route: same-origin JSON only, the draft checked field by field, then saved through the roster's
 * own reader. Answers the refreshed catalog, or the errors that stopped it.
 */
async function saveRoute(
	request: {
		readonly headers: Headers;
		readonly origin: string;
		json(): Promise<unknown>;
	},
	kind: "expert" | "team",
): Promise<{ kind: "json"; value: Json } | { kind: "error"; status: number; message: string }> {
	const body = await sameOriginJson(request);
	if ("kind" in body) return body;
	const draft = kind === "expert" ? expertDraft(body.value) : teamDraft(body.value);
	if ("errors" in draft) return { kind: "error", status: 400, message: draft.errors.join("; ") };
	const result = kind === "expert" ? saveExpert(draft.value as PersonaDraft) : saveTeam(draft.value as TeamDraft);
	if (!result.ok) return { kind: "error", status: 400, message: result.errors.join("; ") };
	latest = result.catalog;
	return { kind: "json", value: result.catalog as unknown as Json };
}

/** One expert as the edit form fills itself: its record and its persona body. */
function readExpert(
	query: URLSearchParams,
): { kind: "json"; value: Json } | { kind: "error"; status: number; message: string } {
	const division = query.get("division") ?? "";
	const slug = query.get("slug") ?? "";
	if (!SLUG.test(division) || !SLUG.test(slug))
		return { kind: "error", status: 400, message: "division and slug must be kebab-case" };
	const path = join(paths().experts, division, `${slug}.md`);
	if (!existsSync(path)) return { kind: "error", status: 404, message: "no such expert" };
	const parsed = parseDocument(readFileSync(path, "utf8"));
	if ("error" in parsed) return { kind: "error", status: 400, message: parsed.error };
	const result = toPersona(parsed, { path, division, slug });
	if ("findings" in result)
		return { kind: "error", status: 400, message: result.findings.map((finding) => finding.message).join("; ") };
	return {
		kind: "json",
		value: { ...result.persona, body: parsed.body.trim() } as unknown as Json,
	};
}

/** One team as the edit form fills itself: its record, members and coordination guidance. */
function readTeam(
	query: URLSearchParams,
): { kind: "json"; value: Json } | { kind: "error"; status: number; message: string } {
	const id = query.get("id") ?? "";
	if (!/^team-[a-z]+$/u.test(id)) return { kind: "error", status: 400, message: "id must read team-<word>" };
	const path = join(paths().teams, `${id}.md`);
	if (!existsSync(path)) return { kind: "error", status: 404, message: "no such team" };
	const parsed = parseDocument(readFileSync(path, "utf8"));
	if ("error" in parsed) return { kind: "error", status: 400, message: parsed.error };
	const result = toTeam(parsed, path);
	if ("findings" in result)
		return { kind: "error", status: 400, message: result.findings.map((finding) => finding.message).join("; ") };
	return {
		kind: "json",
		value: {
			id: result.team.id,
			name: result.team.name,
			description: result.team.description,
			tags: result.team.tags,
			goal: result.team.goal,
			constraints: result.team.constraints,
			deliveryRequirements: result.team.deliveryRequirements,
			examples: result.team.examples,
			coordinatorTemplateId: result.team.coordinatorTemplateId,
			...(result.team.role === undefined ? {} : { role: result.team.role }),
			members: result.team.members,
			body: result.team.body.trim(),
		} as unknown as Json,
	};
}

function text(value: unknown, field: string, errors: string[]): string {
	if (typeof value === "string") return value;
	errors.push(`${field} must be a string`);
	return "";
}

function optionalText(value: unknown, field: string, errors: string[]): string | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value === "string") return value;
	errors.push(`${field} must be a string`);
	return undefined;
}

function stringList(value: unknown, field: string, errors: string[]): string[] {
	if (value === undefined || value === null) return [];
	if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
		errors.push(`${field} must be a list of strings`);
		return [];
	}
	return value as string[];
}

/** A PersonaDraft from an untrusted JSON object, or the field errors. */
function expertDraft(body: Record<string, unknown>): { value: PersonaDraft } | { errors: string[] } {
	const errors: string[] = [];
	const slug = text(body.slug, "slug", errors);
	const name = text(body.name, "name", errors);
	const description = text(body.description, "description", errors);
	const division = text(body.division, "division", errors);
	const personaBody = text(body.body, "body", errors);
	const emoji = optionalText(body.emoji, "emoji", errors);
	const color = optionalText(body.color, "color", errors);
	const vibe = optionalText(body.vibe, "vibe", errors);
	const role = optionalText(body.role, "role", errors);
	if (errors.length > 0) return { errors };
	return {
		value: {
			slug: slug.trim(),
			name: name.trim(),
			description: description.trim(),
			division: division.trim(),
			body: personaBody,
			...(emoji === undefined || emoji.trim() === "" ? {} : { emoji: emoji.trim() }),
			...(color === undefined || color.trim() === "" ? {} : { color: color.trim() }),
			...(vibe === undefined || vibe.trim() === "" ? {} : { vibe: vibe.trim() }),
			...(role === undefined || role.trim() === "" ? {} : { role: role.trim() }),
		},
	};
}

/** A TeamDraft from an untrusted JSON object, or the field errors. */
function teamDraft(body: Record<string, unknown>): { value: TeamDraft } | { errors: string[] } {
	const errors: string[] = [];
	const id = text(body.id, "id", errors);
	const name = text(body.name, "name", errors);
	const description = text(body.description, "description", errors);
	const goal = text(body.goal, "goal", errors);
	const constraints = text(body.constraints, "constraints", errors);
	const deliveryRequirements = text(body.deliveryRequirements, "deliveryRequirements", errors);
	const coordinatorTemplateId = text(body.coordinatorTemplateId, "coordinatorTemplateId", errors);
	const tags = stringList(body.tags, "tags", errors);
	const examples = stringList(body.examples, "examples", errors);
	const role = optionalText(body.role, "role", errors);
	const guidance = optionalText(body.body, "body", errors);
	const rawMembers = Array.isArray(body.members) ? body.members : undefined;
	const members: TeamMember[] = [];
	if (rawMembers === undefined) {
		errors.push("members must be a list");
	} else {
		rawMembers.forEach((item, index) => {
			const member =
				typeof item === "object" && item !== null && !Array.isArray(item)
					? (item as Record<string, unknown>)
					: undefined;
			if (member === undefined) {
				errors.push(`members[${index}] must be an object`);
				return;
			}
			const expertSlug = text(member.expertSlug, `members[${index}].expertSlug`, errors);
			const duty = text(member.duty, `members[${index}].duty`, errors);
			const instructions = text(member.instructions, `members[${index}].instructions`, errors);
			members.push({ expertSlug: expertSlug.trim(), duty, instructions });
		});
	}
	if (errors.length > 0) return { errors };
	return {
		value: {
			id: id.trim(),
			name: name.trim(),
			description: description.trim(),
			tags: tags.map((tag) => tag.trim()).filter((tag) => tag !== ""),
			goal,
			constraints,
			deliveryRequirements,
			examples: examples.map((example) => example.trim()).filter((example) => example !== ""),
			coordinatorTemplateId: coordinatorTemplateId.trim(),
			...(role === undefined || role.trim() === "" ? {} : { role: role.trim() }),
			members,
			body: guidance ?? defaultTeamGuidance,
		},
	};
}

/** The coordination guidance a new team starts with: the coordinator's frame, before any book-specific advice. */
const defaultTeamGuidance = `You coordinate this expert team and are responsible for its final deliverable. The configured members, assignments, goal, constraints, deliverables and user task are provided separately. Do not invent members or tools.

## Preparation and delegation
Establish the task scope and decision goal. Once the scope is clear, delegate promptly instead of doing the whole work yourself. Send a complete brief to each member: the question, goal, known facts, accessible material, scope, user constraints, expected output and unknowns. Do not assume members inherit the conversation, attachments or your instructions unless you pass them.

## Independent analysis
Arrange one round of independent parallel analysis using the configured assignments. Each expert retains their own method. Members return conclusions, evidence with locations, risks, conditions, prioritized actions and open questions for you to reconcile.

## Delivery
After results arrive, align findings by the same requirement or claim, verify that evidence supports the claims, distinguish facts from assumptions, merge duplicates and resolve conflicts by evidence quality rather than votes. Produce one coherent deliverable: conclusion first, then supporting evidence, material disagreements, prioritized actions and open questions. If members fail, use valid results and state the missing expertise.`;

/**
 * A public route must not let another site write through loopback: a cross-origin post or a form-encoded one is
 * refused; the app sends same-origin JSON. Answers the body's object, or the error response to return.
 */
async function sameOriginJson(request: {
	readonly headers: Headers;
	readonly origin: string;
	json(): Promise<unknown>;
}): Promise<{ kind: "error"; status: number; message: string } | { value: Record<string, unknown> }> {
	const origin = request.headers.get("origin");
	if (origin !== null && origin !== request.origin)
		return { kind: "error", status: 403, message: "cross-origin request refused" };
	const type = request.headers.get("content-type")?.toLowerCase() ?? "";
	if (!type.startsWith("application/json"))
		return { kind: "error", status: 415, message: "content-type must be application/json" };
	const body = await request.json();
	if (typeof body !== "object" || body === null || Array.isArray(body))
		return { kind: "error", status: 400, message: "body must be an object" };
	return { value: body as Record<string, unknown> };
}

/** Rebuilds the catalog and the skills after a change, coalesced; a bad file leaves the last good catalog. */
function watchRoster(): void {
	let timer: NodeJS.Timeout | undefined;
	const schedule = () => {
		if (timer !== undefined) clearTimeout(timer);
		timer = setTimeout(() => {
			timer = undefined;
			try {
				// The watchers cover only experts and teams; the catalog write cannot feed itself.
				latest = refresh(false);
			} catch (error) {
				console.error("pi-roam-roster: refresh failed", error);
			}
		}, 150);
		timer.unref();
	};
	for (const folder of [paths().experts, paths().teams]) {
		try {
			watch(folder, { recursive: true }, schedule);
		} catch {
			// Missing folders are created at start; watching is best effort.
		}
	}
}
