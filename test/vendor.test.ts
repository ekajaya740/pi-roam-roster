// The vendored tree as committed: 331 personas in 22 divisions, five teams, bodies pinned by hash, all English but
// the verbatim upstream NOTICE, and every credit present.

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { bodyHash, hasHan, parseDocument } from "../format.ts";

const REPO = fileURLToPath(new URL("../", import.meta.url));
const VENDOR = join(REPO, "vendor");

type Manifest = {
	readonly format: number;
	readonly source: string;
	readonly commit: string;
	readonly counts: { readonly personas: number; readonly divisions: number; readonly teams: number };
	readonly personas: Record<string, string>;
};

const manifest = JSON.parse(readFileSync(join(VENDOR, "manifest.json"), "utf8")) as Manifest;

test("the manifest pins the snapshot and the counts match the tree", () => {
	assert.equal(manifest.format, 1);
	assert.equal(manifest.source, "dsh-agency-agents@176b17c");
	assert.equal(manifest.commit, "176b17c82388be93497b258ee12f6ebb9f28d4f2");
	assert.deepEqual(manifest.counts, { personas: 331, divisions: 22, teams: 5 });
	const divisions = readdirSync(join(VENDOR, "personas")).filter((entry) =>
		statSync(join(VENDOR, "personas", entry)).isDirectory(),
	);
	assert.equal(divisions.length, 22);
	let personas = 0;
	for (const division of divisions) {
		for (const file of readdirSync(join(VENDOR, "personas", division))) {
			if (!file.endsWith(".md")) continue;
			personas += 1;
			const path = join(VENDOR, "personas", division, file);
			const text = readFileSync(path, "utf8");
			assert.ok(!hasHan(text), path);
			const document = parseDocument(text);
			assert.ok(!("error" in document), path);
			assert.equal(document.data.division, division);
			assert.equal(document.data.slug, file.slice(0, -3));
			assert.equal(typeof document.data.description, "string");
			assert.equal(bodyHash(document.body), manifest.personas[`${division}/${file.slice(0, -3)}`], path);
		}
	}
	assert.equal(personas, 331);
});

test("five teams carry English words, 2 to 8 resolving members and the one translated constraints line", () => {
	const teams = readdirSync(join(VENDOR, "teams")).filter((file) => file.endsWith(".md"));
	assert.equal(teams.length, 5);
	const slugs = new Set(
		readdirSync(join(VENDOR, "personas")).flatMap((division) =>
			readdirSync(join(VENDOR, "personas", division))
				.filter((file) => file.endsWith(".md"))
				.map((file) => file.slice(0, -3)),
		),
	);
	for (const file of teams) {
		const path = join(VENDOR, "teams", file);
		const document = parseDocument(readFileSync(path, "utf8"));
		assert.ok(!("error" in document), path);
		assert.ok(!hasHan(readFileSync(path, "utf8")), path);
		assert.equal(document.data.id, file.slice(0, -3));
		assert.equal(
			document.data.constraints,
			"Analyze and review only; state clearly when evidence is insufficient; do not modify or publish without authorization.",
		);
		const members = document.data.members;
		assert.ok(Array.isArray(members));
		assert.ok(members.length >= 2 && members.length <= 8, path);
		for (const member of members) {
			const slug =
				typeof member === "object" && member !== null && "expertSlug" in member ? member.expertSlug : undefined;
			assert.equal(typeof slug, "string", path);
			assert.ok(typeof slug === "string" && slugs.has(slug), `${path}: ${String(slug)}`);
		}
	}
});

test("the license and the notice travel with the snapshot, and CREDITS names everyone", () => {
	const license = readFileSync(join(VENDOR, "LICENSE-agency-agents"), "utf8");
	assert.match(license, /MIT License/);
	assert.match(license, /AgentLand Contributors/);
	const notice = readFileSync(join(VENDOR, "NOTICE-dsh"), "utf8");
	assert.match(notice, /Apache License 2\.0/);
	assert.ok(hasHan(notice), "the upstream NOTICE is Chinese by design");
	const credits = readFileSync(join(REPO, "CREDITS.md"), "utf8");
	for (const name of ["MichengAI", "AgentLand", "Michael Sitarzewski", "jnMetaCode"])
		assert.match(credits, new RegExp(name));
	assert.match(credits, /Apache-2\.0/);
	assert.match(credits, /MIT/);
});
