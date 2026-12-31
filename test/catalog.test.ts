// The roster at runtime: the bundled copy lands in the managed folders, the catalog counts and resolves, bodies
// match the vendor manifest, the skills sit one level down with the teams as siblings, and authoring writes files the
// roster's own reader accepts.

import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { buildCatalog, installBundled, paths, refresh, saveExpert, saveTeam, teamSkillPath } from "../catalog.ts";
import { bodyHash, parseDocument, type TeamDraft } from "../format.ts";

const VENDOR = new URL("../vendor/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", VENDOR), "utf8")) as {
	readonly personas: Record<string, string>;
};

let folder: string;

before(() => {
	folder = mkdtempSync(join(tmpdir(), "pi-roam-roster-"));
	process.env.PI_ROAM_ROSTER_DIR = join(folder, "roster");
	process.env.ROSTER_SKILL = join(folder, "skills", "pi-roam-roster", "roster", "SKILL.md");
	process.env.ROSTER_CATALOG_DIR = join(folder, "catalog");
	process.env.PI_ROAM_ROSTER_VENDOR = new URL("../vendor", import.meta.url).pathname;
	process.env.ROSTER_ROLES_CATALOG = join(folder, "roles.catalog.json");
});

after(() => {
	rmSync(folder, { recursive: true, force: true });
	for (const name of [
		"PI_ROAM_ROSTER_DIR",
		"ROSTER_SKILL",
		"ROSTER_CATALOG_DIR",
		"PI_ROAM_ROSTER_VENDOR",
		"ROSTER_ROLES_CATALOG",
	])
		delete process.env[name];
});

function writeRolesCatalog(
	roles: readonly { name: string; model?: string; thinkingLevel?: string; enabled?: boolean }[],
): void {
	writeFileSync(
		paths().rolesCatalog,
		`${JSON.stringify({
			format: 1,
			generatedAt: new Date().toISOString(),
			roles: roles.map((role) => ({ enabled: true, ...role })),
			findings: [],
		})}\n`,
	);
}

test("the catalog holds the whole roster: 331 experts in 22 divisions and 5 teams", () => {
	const catalog = refresh();
	assert.equal(catalog.format, 2);
	assert.equal(catalog.experts.length, 331);
	assert.equal(catalog.divisions.length, 22);
	assert.equal(catalog.teams.length, 5);
	assert.deepEqual(catalog.findings, []);
	assert.equal(
		catalog.divisions.reduce((sum, division) => sum + division.count, 0),
		331,
	);
	assert.ok(!Number.isNaN(Date.parse(catalog.generatedAt)));
	for (const expert of catalog.experts) {
		assert.notEqual(expert.description.trim(), "", expert.slug);
		assert.ok(!/\p{Script=Han}/u.test(expert.description), expert.slug);
		assert.equal(expert.source, "dsh-agency-agents@176b17c");
		assert.equal(expert.provenance, "bundled");
		assert.equal(expert.role, undefined);
		assert.ok(expert.path.startsWith(paths().experts), expert.path);
	}
	for (const team of catalog.teams) assert.equal(team.provenance, "bundled");
});

test("every team member resolves to a copied expert", () => {
	const catalog = buildCatalog();
	const slugs = new Set(catalog.experts.map((expert) => expert.slug));
	for (const team of catalog.teams) {
		assert.ok(team.members.length >= 2 && team.members.length <= 8, team.id);
		assert.equal(new Set(team.members.map((member) => member.expertSlug)).size, team.members.length, team.id);
		for (const member of team.members) assert.ok(slugs.has(member.expertSlug), `${team.id}: ${member.expertSlug}`);
		assert.notEqual(team.constraints.trim(), "", team.id);
	}
});

test("every copied body still hashes to the manifest's upstream body", () => {
	const catalog = buildCatalog();
	for (const expert of catalog.experts) {
		const document = parseDocument(readFileSync(expert.path, "utf8"));
		assert.ok(!("error" in document), expert.slug);
		const expected = manifest.personas[`${expert.division}/${expert.slug}`];
		assert.equal(typeof expected, "string", expert.slug);
		assert.equal(bodyHash(document.body), expected, expert.slug);
	}
});

test("installing the bundle twice writes nothing the second time", () => {
	installBundled();
	const sample = join(paths().experts, "engineering", "engineering-software-architect.md");
	const before = statSync(sample).mtimeMs;
	installBundled();
	assert.equal(statSync(sample).mtimeMs, before);
	assert.equal(readdirSync(join(paths().experts, "engineering")).filter((name) => name.endsWith(".md")).length, 74);
});

test("a person's edit of a bundled persona is kept and turns its provenance to user", () => {
	installBundled();
	const file = join(paths().experts, "engineering", "engineering-software-architect.md");
	const original = readFileSync(file, "utf8");
	writeFileSync(file, `${original}\nA person's addition.\n`);
	const catalog = refresh();
	const expert = catalog.experts.find((entry) => entry.slug === "engineering-software-architect");
	assert.equal(expert?.provenance, "user");
	installBundled();
	assert.ok(readFileSync(file, "utf8").includes("A person's addition."));
	writeFileSync(file, original);
	assert.equal(
		buildCatalog().experts.find((entry) => entry.slug === "engineering-software-architect")?.provenance,
		"bundled",
	);
});

test("a role named by an expert reaches the catalog and the skill shows the role's model", () => {
	writeRolesCatalog([{ name: "slow", model: "acme/slow", thinkingLevel: "high" }]);
	const saved = saveExpert({
		slug: "test-historian",
		division: "academic",
		name: "Historian",
		description: "Reads the record closely.",
		role: "slow",
		body: "You are a careful historian.",
	});
	assert.ok(saved.ok, saved.ok ? "" : saved.errors.join("; "));
	const expert = saved.catalog.experts.find((entry) => entry.slug === "test-historian");
	assert.equal(expert?.role, "slow");
	assert.equal(expert?.provenance, "user");
	assert.match(saved.path, /experts\/academic\/test-historian\.md$/);
	const skill = readFileSync(paths().skill, "utf8");
	assert.ok(skill.includes("role_spawn_with_fallback"));
	assert.ok(skill.includes("`name` set"));
	assert.ok(skill.includes("role: slow → model: acme/slow · thinking: high"));
	rmSync(saved.path, { force: true });
});

test("role findings are advisory: a missing or disabled role warns only when role's catalog is readable", () => {
	writeRolesCatalog([
		{ name: "slow", model: "acme/slow" },
		{ name: "off", model: "acme/off", enabled: false },
	]);
	const missing = saveExpert({
		slug: "test-missing-role",
		division: "academic",
		name: "Missing",
		description: "Names a role role does not list.",
		role: "ghost",
		body: "You are a test.",
	});
	assert.ok(missing.ok);
	assert.ok(
		missing.catalog.findings.some(
			(finding) => finding.level === "warning" && /role ghost is not defined/.test(finding.message),
		),
	);
	const disabled = saveExpert({
		slug: "test-missing-role",
		division: "academic",
		name: "Missing",
		description: "Names a role role disabled.",
		role: "off",
		body: "You are a test.",
	});
	assert.ok(disabled.ok);
	assert.ok(
		disabled.catalog.findings.some(
			(finding) => finding.level === "warning" && /role off is disabled/.test(finding.message),
		),
	);
	rmSync(paths().rolesCatalog, { force: true });
	rmSync(paths().experts + "/academic/test-missing-role.md", { force: true });
	assert.deepEqual(buildCatalog().findings, []);
});

test("saving an expert rejects a bad draft and accepts a valid one", () => {
	const bad = saveExpert({
		slug: "Bad Slug!",
		division: "academic",
		name: "Bad",
		description: "Bad.",
		body: "Body.",
	});
	assert.equal(bad.ok, false);
	const badRole = saveExpert({
		slug: "test-bad-role",
		division: "academic",
		name: "Bad Role",
		description: "Bad role.",
		role: "Not A Role",
		body: "Body.",
	});
	assert.equal(badRole.ok, false);
	assert.ok(!badRole.ok && badRole.errors.some((error) => /role must be a kebab-case/.test(error)));
});

test("saving a team validates through the roster reader and writes a team skill", () => {
	const draft: TeamDraft = {
		id: "team-test",
		name: "Test Team",
		description: "Reviews a thing from two sides.",
		tags: ["Testing", "Review"],
		goal: "Judge the thing.",
		constraints: "Evidence only: no guesses.",
		deliveryRequirements: "One verdict with reasons.",
		examples: ["Review this plan."],
		coordinatorTemplateId: "team-coordinator",
		role: "slow",
		members: [
			{ expertSlug: "academic-historian", duty: "Context", instructions: "Say what came before." },
			{ expertSlug: "academic-psychologist", duty: "People", instructions: "Say how people react." },
		],
		body: "You coordinate the test team.",
	};
	const saved = saveTeam(draft);
	assert.ok(saved.ok, saved.ok ? "" : saved.errors.join("; "));
	const team = saved.catalog.teams.find((entry) => entry.id === "team-test");
	assert.equal(team?.provenance, "user");
	assert.equal(team?.role, "slow");
	const skill = readFileSync(teamSkillPath("team-test"), "utf8");
	assert.ok(skill.includes("academic-historian"));
	assert.ok(skill.includes("role_spawn_with_fallback"));
	const tooFew = saveTeam({ ...draft, members: draft.members.slice(0, 1) });
	assert.equal(tooFew.ok, false);
	assert.ok(!tooFew.ok && tooFew.errors.some((error) => /2 to 8 members/.test(error)));
	rmSync(paths().teams + "/team-test.md", { force: true });
	refresh();
	assert.equal(
		buildCatalog().teams.some((entry) => entry.id === "team-test"),
		false,
	);
});

test("the index skill sits one level down, the team skills are its siblings, and nothing hides them", () => {
	const catalog = refresh();
	const skill = paths().skill;
	const base = join(folder, "skills", "pi-roam-roster");
	assert.ok(readFileSync(skill, "utf8").includes("pi__subagents__tools__spawn"));
	const index = readFileSync(skill, "utf8");
	for (const division of catalog.divisions) assert.ok(index.includes(`### ${division.id}`), division.id);
	for (const team of catalog.teams) {
		assert.ok(index.includes(`\`${team.id}\``), team.id);
		assert.equal(teamSkillPath(team.id), join(base, "teams", team.id, "SKILL.md"));
		const teamSkill = readFileSync(teamSkillPath(team.id), "utf8");
		for (const member of team.members) assert.ok(teamSkill.includes(member.duty), `${team.id}: ${member.duty}`);
	}
	assert.throws(() => statSync(join(base, "SKILL.md")), /ENOENT/);
	assert.equal(readdirSync(join(base, "teams")).length, catalog.teams.length);
	const written = JSON.parse(readFileSync(paths().catalog, "utf8")) as { readonly experts: unknown[] };
	assert.equal(written.experts.length, 331);
});
