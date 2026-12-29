// The Roster app: reads the resolved catalog from the plugin's public route and shows every division's experts and
// the teams, with one filter over both. Read-only: the files are edited on disk, never here.

import { Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, GroupIcon, SearchField } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { CATALOG_PATH, RosterApp as RosterAppId } from "./contract.ts";
import { messages } from "./messages.ts";

type Expert = {
	readonly slug: string;
	readonly name: string;
	readonly description: string;
	readonly division: string;
	readonly color?: string;
	readonly emoji?: string;
	readonly vibe?: string;
	readonly source: string;
	readonly path: string;
	readonly model?: string;
	readonly fallbackModel?: string;
};

type Member = { readonly expertSlug: string; readonly duty: string; readonly instructions: string };

type Team = {
	readonly id: string;
	readonly name: string;
	readonly description: string;
	readonly tags: readonly string[];
	readonly members: readonly Member[];
	readonly path: string;
};

type Division = { readonly id: string; readonly count: number };

type Finding = { readonly file: string; readonly level: "error" | "warning"; readonly message: string };

type Catalog = {
	readonly format: 1;
	readonly generatedAt: string;
	readonly divisions: readonly Division[];
	readonly experts: readonly Expert[];
	readonly teams: readonly Team[];
	readonly findings: readonly Finding[];
};

export default defineFacet((_host, self) => {
	appView(self, {
		id: RosterAppId,
		title: messages.message("app"),
		icon: GroupIcon,
		component: RosterApp,
	});
	self.contribute(Translations, messages.translations);
});

function RosterApp() {
	const [catalog, setCatalog] = useState<Catalog | undefined>();
	const [error, setError] = useState<string | undefined>();
	const [query, setQuery] = useState("");

	useEffect(() => {
		let live = true;
		void (async () => {
			try {
				const response = await fetch(CATALOG_PATH, { cache: "no-store" });
				if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
				const next = (await response.json()) as Catalog;
				if (live) {
					setCatalog(next);
					setError(undefined);
				}
			} catch (reason) {
				if (live) setError(String(reason));
			}
		})();
		return () => {
			live = false;
		};
	}, []);

	if (catalog === undefined) return <Text data-roster-state>{error ?? "Loading roster…"}</Text>;

	const needle = query.trim().toLowerCase();
	const experts = catalog.experts.filter((expert) =>
		matches(needle, expert.slug, expert.name, expert.division, expert.description),
	);
	const teams = catalog.teams.filter(
		(team) =>
			matches(needle, team.id, team.name, team.description) ||
			team.members.some((member) => matches(needle, member.expertSlug, member.duty)),
	);

	return (
		<Stack gap="small">
			<Text data-roster-title>Roster</Text>
			<Text data-roster-summary>
				{catalog.experts.length} experts in {catalog.divisions.length} divisions, {catalog.teams.length} teams.
			</Text>
			<SearchField
				data={{ "data-roster-filter": "" }}
				onChange={setQuery}
				placeholder="Filter experts and teams"
				value={query}
			/>
			<Text data-roster-count>
				{experts.length} experts, {teams.length} teams shown.
			</Text>
			{catalog.divisions.map((division) => {
				const rows = experts.filter((expert) => expert.division === division.id);
				if (rows.length === 0) return null;
				return (
					<Stack data-roster-division={division.id} gap="small" key={division.id}>
						<Text>
							{division.id} ({division.count})
						</Text>
						{rows.map((expert) => (
							<Stack data-roster-expert={expert.slug} gap="small" key={expert.slug}>
								<Text>
									{expert.emoji === undefined ? "" : `${expert.emoji} `}
									{expert.name} — {expert.slug}
								</Text>
								<Text>
									{expert.division}
									{expert.model === undefined ? "" : ` · model: ${expert.model}`}
									{expert.fallbackModel === undefined ? "" : ` · fallback: ${expert.fallbackModel}`}
								</Text>
								<Text>{expert.description}</Text>
								<Text>{expert.path}</Text>
							</Stack>
						))}
					</Stack>
				);
			})}
			{experts.length === 0 && <Text data-roster-empty>No experts match the filter.</Text>}
			<Text data-roster-teams>Teams</Text>
			{teams.length === 0 && <Text>No teams match the filter.</Text>}
			{teams.map((team) => (
				<Stack data-roster-team={team.id} gap="small" key={team.id}>
					<Text>
						{team.name} — {team.id}
					</Text>
					<Text>{team.description}</Text>
					<Text>{team.tags.length === 0 ? "" : `tags: ${team.tags.join(", ")}`}</Text>
					<Text>members: {team.members.map((member) => member.expertSlug).join(", ")}</Text>
					{team.members.map((member) => (
						<Text key={member.expertSlug}>
							{member.expertSlug} — {member.duty}
						</Text>
					))}
					<Text>{team.path}</Text>
				</Stack>
			))}
			{error !== undefined && <Text data-roster-error>{error}</Text>}
			{catalog.findings.map((finding) => (
				<Text key={`${finding.file}:${finding.message}`} data-roster-finding>
					{finding.level}: {finding.file} — {finding.message}
				</Text>
			))}
		</Stack>
	);
}

function matches(needle: string, ...fields: readonly string[]): boolean {
	return needle === "" || fields.some((field) => field.toLowerCase().includes(needle));
}
