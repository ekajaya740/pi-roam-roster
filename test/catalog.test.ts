// The roster at runtime: the bundled copy lands in the managed folders, the catalog counts and resolves, bodies
// match the vendor manifest, and the skills sit one level down with the teams as siblings.

import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { buildCatalog, installBundled, paths, refresh, teamSkillPath } from "../catalog.ts";
import { bodyHash, parseDocument } from "../format.ts";

const VENDOR = new URL("../vendor/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", VENDOR), "utf8")) as {
	readonly personas: Record<string, string>;
};

let folder: string;

before(() => {
	folder = mkdtempSync(join(tmpdir(), "pi-roam-roster-"));
	process.env.PI_ROAM_ROSTER_DIR = join(folder, "roster");
	process.env.ROSTER_SETTINGS = join(folder, "roster.json");
	process.env.ROSTER_SKILL = join(folder, "skills", "pi-roam-roster", "roster", "SKILL.md");
	process.env.ROSTER_CATALOG_DIR = join(folder, "catalog");
	process.env.PI_ROAM_ROSTER_VENDOR = new URL("../vendor", import.meta.url).pathname;
});

after(() => {
	rmSync(folder, { recursive: true, force: true });
	for (const name of [
		"PI_ROAM_ROSTER_DIR",
		"ROSTER_SETTINGS",
		"ROSTER_SKILL",
		"ROSTER_CATALOG_DIR",
		"PI_ROAM_ROSTER_VENDOR",
	])
		delete process.env[name];
});

test("the catalog holds the whole roster: 331 experts in 22 divisions and 5 teams", () => {
	const catalog = refresh();
	assert.equal(catalog.format, 1);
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
		assert.ok(expert.path.startsWith(paths().experts), expert.path);
	}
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

test("a model override in roster.json reaches the catalog", () => {
	writeFileSync(
		paths().settings,
		`${JSON.stringify({
			models: { "engineering-software-architect": "acme/architect" },
			retry: { modelFallback: true, fallbackChains: { "acme/*": ["other/*"] } },
		})}\n`,
	);
	const catalog = refresh();
	const expert = catalog.experts.find((entry) => entry.slug === "engineering-software-architect");
	assert.equal(expert?.model, "acme/architect");
	assert.equal(expert?.fallbackModel, "other/architect");
	writeFileSync(
		paths().settings,
		`${JSON.stringify({
			models: { "engineering-software-architect": "acme/architect" },
			retry: { modelFallback: true, fallbackChains: { "acme/*": [1] } },
		})}\n`,
	);
	const broken = buildCatalog();
	const brokenExpert = broken.experts.find((entry) => entry.slug === "engineering-software-architect");
	assert.equal(brokenExpert?.model, "acme/architect");
	assert.equal(brokenExpert?.fallbackModel, undefined);
	assert.ok(broken.findings.some((finding) => finding.message.includes("fallbackChains")));
	writeFileSync(paths().settings, "{}\n");
	assert.equal(
		buildCatalog().experts.find((entry) => entry.slug === "engineering-software-architect")?.model,
		undefined,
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
