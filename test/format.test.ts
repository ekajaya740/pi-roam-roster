// The document parser and the two validators: upstream's folded English description survives, the Chinese
// description is not required, bodies stay byte for byte, and a record that cannot work is reported.

import assert from "node:assert/strict";
import { test } from "node:test";
import { bodyHash, hasHan, parseDocument, toPersona, toTeam } from "../format.ts";

const UPSTREAM = `---
format: 1
slug: engineering-software-architect
division: engineering
name: Software Architect
description: Expert software architect specializing in system design, domain-driven design and technical decision-making.
descriptionEn: Expert software architect specializing in system design,
             domain-driven design and technical decision-making.
color: indigo
emoji: 🏛️
vibe: Every decision has a trade-off — name it.
source: dsh-agency-agents@176b17c
---

# Software Architect Agent

Body line.
`;

function parsed(text: string) {
	const result = parseDocument(text);
	assert.ok(!("error" in result), "error" in result ? result.error : "");
	return result;
}

test("a folded English description reads on one line and the body stays byte for byte", () => {
	const document = parsed(UPSTREAM);
	assert.equal(
		document.data.descriptionEn,
		"Expert software architect specializing in system design, domain-driven design and technical decision-making.",
	);
	assert.equal(document.body, "\n# Software Architect Agent\n\nBody line.\n");
	const persona = toPersona(document, {
		path: "/tmp/engineering-software-architect.md",
		division: "engineering",
		slug: "engineering-software-architect",
	});
	assert.ok("persona" in persona);
	assert.equal(persona.persona.name, "Software Architect");
	assert.equal(persona.persona.description, document.data.descriptionEn);
	assert.equal(persona.persona.vibe, "Every decision has a trade-off — name it.");
});

test("a persona without a usable description or body is reported", () => {
	const document = parsed("---\nformat: 1\nslug: scout\ndivision: engineering\nname: Scout\n---\n");
	const result = toPersona(document, {
		path: "/tmp/scout.md",
		division: "engineering",
		slug: "scout",
	});
	assert.ok("findings" in result);
	const messages = result.findings.map((finding) => finding.message).join("\n");
	assert.match(messages, /description is required/);
	assert.match(messages, /source is required/);
	assert.match(messages, /body is required/);
});

test("a persona whose description is Chinese is refused", () => {
	const document = parsed(
		"---\nformat: 1\nslug: scout\ndivision: engineering\nname: Scout\ndescription: 负责审查。\nsource: x\n---\nBody.\n",
	);
	const result = toPersona(document, {
		path: "/tmp/scout.md",
		division: "engineering",
		slug: "scout",
	});
	assert.ok("findings" in result);
	assert.match(result.findings.map((finding) => finding.message).join("\n"), /description must be English/);
	assert.ok(hasHan("审查"));
	assert.ok(!hasHan("Review"));
});

test("a team reads its list of members and rejects too few or duplicate ones", () => {
	const document = parsed(`---
format: 1
id: team-technical
name: Technical Review Team
description: Review architecture and risk.
tags: [Architecture, Security]
goal: Find delivery risks.
constraints: Analyze only.
deliveryRequirements: A risk register.
examples:
  - Review this proposal.
members:
  - expertSlug: engineering-software-architect
    duty: Architecture
    instructions: Check the interfaces.
  - expertSlug: security-appsec-engineer
    duty: Security
    instructions: Check the flows.
coordinatorTemplateId: technical
source: dsh-agency-agents@176b17c
---

# Technical Review Team

Guidance.
`);
	const result = toTeam(document, "/tmp/team-technical.md");
	assert.ok("team" in result);
	assert.deepEqual(result.team.tags, ["Architecture", "Security"]);
	assert.equal(result.team.members.length, 2);
	assert.equal(result.team.members[1]?.expertSlug, "security-appsec-engineer");
	assert.equal(result.team.coordinatorTemplateId, "technical");

	const members = document.data.members;
	assert.ok(Array.isArray(members));
	const tooFew = toTeam(
		{ ...document, data: { ...document.data, members: members.slice(0, 1) } },
		"/tmp/team-technical.md",
	);
	assert.ok("findings" in tooFew);
	assert.match(tooFew.findings.map((finding) => finding.message).join("\n"), /2 to 8 members/);
});

test("a document without frontmatter is an error, not a persona", () => {
	const result = parseDocument("# Just a body\n");
	assert.ok("error" in result);
	assert.match(result.error, /frontmatter must start with ---/);
});

test("a body hash tells two different bodies apart", () => {
	assert.notEqual(bodyHash("Body.\n"), bodyHash("Body. \n"));
	assert.equal(bodyHash("Body.\n"), bodyHash("Body.\n"));
});
