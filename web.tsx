// The Roster app: reads the resolved catalog from the plugin's public route, shows every division's experts and the
// teams with one filter, and authors experts and teams. An expert names an ekajaya.role role; the app reads role's
// public catalog only to show the model a role routes to and to offer the roles — no import and no dependency:
// without role the role column and picker stay away and an expert runs on the default spawn.

import { Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, GroupIcon, SearchField } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { CATALOG_PATH, EXPERT_PATH, RosterApp as RosterAppId, TEAM_PATH } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./web.module.css";

/** ekajaya.role's public catalog route: read-only, optional. */
const ROLE_CATALOG = "/x/ekajaya.role/catalog";

type Expert = {
	readonly slug: string;
	readonly name: string;
	readonly description: string;
	readonly division: string;
	readonly color?: string;
	readonly emoji?: string;
	readonly vibe?: string;
	readonly role?: string;
	readonly source: string;
	readonly path: string;
	readonly provenance: "bundled" | "user";
};

type Member = { readonly expertSlug: string; readonly duty: string; readonly instructions: string };

type Team = {
	readonly id: string;
	readonly name: string;
	readonly description: string;
	readonly tags: readonly string[];
	readonly goal: string;
	readonly constraints: string;
	readonly deliveryRequirements: string;
	readonly examples: readonly string[];
	readonly coordinatorTemplateId: string;
	readonly role?: string;
	readonly members: readonly Member[];
	readonly path: string;
	readonly provenance: "bundled" | "user";
};

type Division = { readonly id: string; readonly count: number };

type Finding = { readonly file: string; readonly level: "error" | "warning"; readonly message: string };

type Catalog = {
	readonly format: number;
	readonly generatedAt: string;
	readonly divisions: readonly Division[];
	readonly experts: readonly Expert[];
	readonly teams: readonly Team[];
	readonly findings: readonly Finding[];
};

type RoleInfo = {
	readonly name: string;
	readonly model?: string;
	readonly thinkingLevel?: string;
	readonly enabled: boolean;
};

type Panel =
	| { readonly kind: "none" }
	| { readonly kind: "expert"; readonly edit?: { readonly slug: string; readonly division: string } }
	| { readonly kind: "team"; readonly edit?: string };

export default defineFacet((_host, self) => {
	appView(self, {
		id: RosterAppId,
		title: messages.message("app"),
		icon: GroupIcon,
		component: RosterApp,
	});
	self.contribute(Translations, messages.translations);
});

async function fetchRoles(): Promise<readonly RoleInfo[] | undefined> {
	try {
		const response = await fetch(ROLE_CATALOG, { cache: "no-store" });
		if (!response.ok) return undefined;
		const body = (await response.json()) as unknown;
		if (typeof body !== "object" || body === null) return undefined;
		const list = Reflect.get(body, "roles");
		if (!Array.isArray(list)) return undefined;
		const roles: RoleInfo[] = [];
		for (const item of list) {
			if (typeof item !== "object" || item === null) continue;
			const name = Reflect.get(item, "name");
			if (typeof name !== "string") continue;
			const model = Reflect.get(item, "model");
			const thinkingLevel = Reflect.get(item, "thinkingLevel");
			roles.push({
				name,
				enabled: Reflect.get(item, "enabled") !== false,
				...(typeof model === "string" ? { model } : {}),
				...(typeof thinkingLevel === "string" ? { thinkingLevel } : {}),
			});
		}
		return roles;
	} catch {
		return undefined;
	}
}

async function postJson(path: string, body: unknown): Promise<Catalog> {
	const response = await fetch(path, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
	if (!response.ok) {
		const text = await response.text().catch(() => "");
		let message = text.trim() === "" ? `${response.status} ${response.statusText}` : text;
		try {
			const parsed = JSON.parse(text) as unknown;
			if (typeof parsed === "object" && parsed !== null) {
				const detail = Reflect.get(parsed, "message") ?? Reflect.get(parsed, "error");
				if (typeof detail === "string") message = detail;
			}
		} catch {
			// Not JSON: keep the text.
		}
		throw new Error(message);
	}
	return (await response.json()) as Catalog;
}

/** A role as the list shows it: its name, then the model and thinking level role routes it to. */
function roleSummary(role: string | undefined, roles: readonly RoleInfo[] | undefined): string {
	if (role === undefined) return "default spawn";
	const info = roles?.find((item) => item.name === role);
	if (info === undefined) return `role: ${role}`;
	const details = [
		info.model === undefined ? undefined : info.model,
		info.thinkingLevel === undefined ? undefined : info.thinkingLevel,
		info.enabled ? undefined : "disabled",
	].filter((item): item is string => item !== undefined);
	return details.length === 0 ? `role: ${role}` : `role: ${role} → ${details.join(" · ")}`;
}

function RosterApp() {
	const [catalog, setCatalog] = useState<Catalog | undefined>();
	const [roles, setRoles] = useState<readonly RoleInfo[] | undefined>();
	const [error, setError] = useState<string | undefined>();
	const [query, setQuery] = useState("");
	const [tab, setTab] = useState<"experts" | "teams">("experts");
	const [division, setDivision] = useState("all");
	const [panel, setPanel] = useState<Panel>({ kind: "none" });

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
		void fetchRoles().then((next) => {
			if (live) setRoles(next);
		});
		return () => {
			live = false;
		};
	}, []);

	if (catalog === undefined) return <Text data-roster-state>{error ?? "Loading roster…"}</Text>;

	if (panel.kind === "expert") {
		return (
			<div className={styles.app}>
				<ExpertForm
					divisions={catalog.divisions}
					edit={panel.edit}
					onCancel={() => setPanel({ kind: "none" })}
					onSaved={(next) => {
						setCatalog(next);
						setPanel({ kind: "none" });
					}}
					roles={roles}
				/>
			</div>
		);
	}
	if (panel.kind === "team") {
		return (
			<div className={styles.app}>
				<TeamForm
					edit={panel.edit}
					experts={catalog.experts}
					onCancel={() => setPanel({ kind: "none" })}
					onSaved={(next) => {
						setCatalog(next);
						setPanel({ kind: "none" });
					}}
					roles={roles}
				/>
			</div>
		);
	}

	const needle = query.trim().toLowerCase();
	const experts = catalog.experts.filter((expert) =>
		matches(needle, expert.slug, expert.name, expert.division, expert.description, expert.role ?? ""),
	);
	const teams = catalog.teams.filter(
		(team) =>
			matches(needle, team.id, team.name, team.description, team.role ?? "") ||
			team.members.some((member) => matches(needle, member.expertSlug, member.duty)),
	);
	const divisionCounts = catalog.divisions
		.map((entry) => ({ id: entry.id, count: experts.filter((expert) => expert.division === entry.id).length }))
		.filter((entry) => entry.count > 0);
	const visibleExperts = division === "all" ? experts : experts.filter((expert) => expert.division === division);

	return (
		<div className={styles.app}>
			<header className={styles.head}>
				<div>
					<h1 className={styles.title} data-roster-title>
						Roster
					</h1>
					<p className={styles.subtitle} data-roster-summary>
						{catalog.experts.length} experts in {catalog.divisions.length} divisions · {catalog.teams.length}{" "}
						teams
					</p>
				</div>
				<div className={styles.headActions}>
					<button
						className={styles.button + " " + styles.primary}
						data-roster-add-expert
						onClick={() => setPanel({ kind: "expert" })}
						type="button"
					>
						Add expert
					</button>
					<button
						className={styles.button}
						data-roster-new-team
						onClick={() => setPanel({ kind: "team" })}
						type="button"
					>
						New team
					</button>
				</div>
			</header>
			<div className={styles.tabs} data-roster-tabs>
				<button data-active={tab === "experts"} onClick={() => setTab("experts")} type="button">
					Experts <span className={styles.tabCount}>{catalog.experts.length}</span>
				</button>
				<button data-active={tab === "teams"} onClick={() => setTab("teams")} type="button">
					Teams <span className={styles.tabCount}>{catalog.teams.length}</span>
				</button>
			</div>
			<div className={styles.toolbar}>
				<div className={styles.search}>
					<SearchField
						data={{ "data-roster-filter": "" }}
						onChange={setQuery}
						placeholder={tab === "experts" ? "Filter experts" : "Filter teams"}
						value={query}
					/>
				</div>
				<span className={styles.resultLine} data-roster-count>
					{experts.length} experts, {teams.length} teams shown.
				</span>
			</div>
			{tab === "experts" ? (
				<div className={styles.columns}>
					<nav aria-label="Divisions" className={styles.divisions}>
						<button data-active={division === "all"} onClick={() => setDivision("all")} type="button">
							<span>All experts</span>
							<span className={styles.num}>{experts.length}</span>
						</button>
						{divisionCounts.map((entry) => (
							<button
								data-active={division === entry.id}
								data-roster-division={entry.id}
								key={entry.id}
								onClick={() => setDivision(entry.id)}
								type="button"
							>
								<span>{entry.id}</span>
								<span className={styles.num}>{entry.count}</span>
							</button>
						))}
					</nav>
					<section className={styles.gridWrap}>
						{visibleExperts.length === 0 ? (
							<p className={styles.empty} data-roster-empty>
								No experts match the filter.
							</p>
						) : (
							<div className={styles.grid}>
								{visibleExperts.map((expert) => (
									<article className={styles.card} data-roster-expert={expert.slug} key={expert.slug}>
										<div className={styles.cardHead}>
											<span className={styles.avatar} aria-hidden="true">
												{expert.emoji ?? <span className={styles.avatarText}>{initials(expert.name)}</span>}
											</span>
											<span className={styles.cardTitle}>
												<span className={styles.cardName}>{expert.name}</span>
												<span className={styles.slug}>{expert.slug}</span>
											</span>
											{expert.provenance === "user" ? <span className={styles.badge}>custom</span> : null}
										</div>
										<div className={styles.chips} data-roster-expert-role>
											<span
												className={styles.chip}
												data-kind={expert.role === undefined ? "default" : "role"}
											>
												{roleSummary(expert.role, roles)}
											</span>
										</div>
										<p className={styles.desc}>{expert.description}</p>
										<div className={styles.cardFoot}>
											<span className={styles.path} title={expert.path}>
												{expert.division} · {expert.path}
											</span>
											<button
												className={styles.button + " " + styles.small}
												data-roster-edit-expert={expert.slug}
												onClick={() =>
													setPanel({
														kind: "expert",
														edit: { slug: expert.slug, division: expert.division },
													})
												}
												type="button"
											>
												Edit
											</button>
										</div>
									</article>
								))}
							</div>
						)}
					</section>
				</div>
			) : (
				<section className={styles.gridWrap} data-roster-teams>
					{teams.length === 0 ? (
						<p className={styles.empty}>No teams match the filter.</p>
					) : (
						<div className={styles.grid}>
							{teams.map((team) => (
								<article className={styles.card} data-roster-team={team.id} key={team.id}>
									<div className={styles.cardHead}>
										<span className={styles.avatar} aria-hidden="true">
											<span className={styles.avatarText}>{initials(team.name)}</span>
										</span>
										<span className={styles.cardTitle}>
											<span className={styles.cardName}>{team.name}</span>
											<span className={styles.slug}>{team.id}</span>
										</span>
										{team.provenance === "user" ? <span className={styles.badge}>custom</span> : null}
									</div>
									<div className={styles.chips} data-roster-team-role>
										<span className={styles.chip} data-kind={team.role === undefined ? "default" : "role"}>
											{roleSummary(team.role, roles)}
										</span>
										{team.tags.map((tag) => (
											<span className={styles.chip} key={tag}>
												{tag}
											</span>
										))}
									</div>
									<p className={styles.desc}>{team.description}</p>
									<ul className={styles.members}>
										{team.members.map((member) => (
											<li key={member.expertSlug}>
												<span className={styles.memberSlug}>{member.expertSlug}</span>
												<span className={styles.memberDuty}>{member.duty}</span>
											</li>
										))}
									</ul>
									<div className={styles.cardFoot}>
										<span className={styles.path} title={team.path}>
											{team.path}
										</span>
										<button
											className={styles.button + " " + styles.small}
											data-roster-edit-team={team.id}
											onClick={() => setPanel({ kind: "team", edit: team.id })}
											type="button"
										>
											Edit
										</button>
									</div>
								</article>
							))}
						</div>
					)}
				</section>
			)}
			{error !== undefined ? (
				<p className={styles.notice + " " + styles.noticeError} data-roster-error>
					{error}
				</p>
			) : null}
			{catalog.findings.length > 0 ? (
				<div className={styles.notice}>
					{catalog.findings.map((finding) => (
						<span key={finding.file + ":" + finding.message} data-roster-finding>
							{finding.level}: {finding.file} — {finding.message}
						</span>
					))}
				</div>
			) : null}
		</div>
	);
}

/** A name's initials for its avatar: "Software Architect" → "SA". */
function initials(name: string): string {
	const words = name
		.trim()
		.split(/\s+/u)
		.filter((word) => word !== "");
	if (words.length === 1) return (words[0] ?? "").slice(0, 2).toUpperCase();
	return ((words[0]?.[0] ?? "") + (words[words.length - 1]?.[0] ?? "")).toUpperCase();
}

type ExpertDraft = {
	slug: string;
	division: string;
	name: string;
	description: string;
	emoji: string;
	color: string;
	vibe: string;
	role: string;
	body: string;
};

const EMPTY_EXPERT = (division: string): ExpertDraft => ({
	slug: "",
	division,
	name: "",
	description: "",
	emoji: "",
	color: "",
	vibe: "",
	role: "",
	body: "",
});

/** The form for one expert: a new one, or an existing one loaded by its division and slug. */
function ExpertForm({
	edit,
	divisions,
	roles,
	onSaved,
	onCancel,
}: {
	readonly edit?: { readonly slug: string; readonly division: string };
	readonly divisions: readonly Division[];
	readonly roles: readonly RoleInfo[] | undefined;
	readonly onSaved: (catalog: Catalog) => void;
	readonly onCancel: () => void;
}) {
	const [draft, setDraft] = useState<ExpertDraft | undefined>(
		edit === undefined ? EMPTY_EXPERT(divisions[0]?.id ?? "general") : undefined,
	);
	const [loadingError, setLoadingError] = useState<string | undefined>();
	const [saveError, setSaveError] = useState<string | undefined>();
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		if (edit === undefined) return;
		let live = true;
		const url = `${EXPERT_PATH}?division=${encodeURIComponent(edit.division)}&slug=${encodeURIComponent(edit.slug)}`;
		fetch(url, { cache: "no-store" })
			.then(async (response) => {
				if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
				const expert = (await response.json()) as Expert & { readonly body: string };
				if (!live) return;
				setDraft({
					slug: expert.slug,
					division: expert.division,
					name: expert.name,
					description: expert.description,
					emoji: expert.emoji ?? "",
					color: expert.color ?? "",
					vibe: expert.vibe ?? "",
					role: expert.role ?? "",
					body: expert.body,
				});
			})
			.catch((reason) => {
				if (live) setLoadingError(String(reason));
			});
		return () => {
			live = false;
		};
	}, [edit]);

	if (loadingError !== undefined) return <Text className={styles.error}>{loadingError}</Text>;
	if (draft === undefined) return <Text>Loading expert…</Text>;

	const set = <K extends keyof ExpertDraft>(key: K, value: ExpertDraft[K]) =>
		setDraft((previous) => (previous === undefined ? previous : { ...previous, [key]: value }));

	const save = async (event: { preventDefault(): void }) => {
		event.preventDefault();
		setBusy(true);
		setSaveError(undefined);
		try {
			const next = await postJson(EXPERT_PATH, draft);
			onSaved(next);
		} catch (reason) {
			setSaveError(reason instanceof Error ? reason.message : String(reason));
		} finally {
			setBusy(false);
		}
	};

	return (
		<form className={styles.form} data-roster-expert-form onSubmit={(event) => void save(event)}>
			<Text>{edit === undefined ? "Add expert" : `Edit ${edit.slug}`}</Text>
			<label className={styles.field}>
				<span>Slug</span>
				<input
					disabled={edit !== undefined}
					onChange={(event) => set("slug", event.currentTarget.value)}
					placeholder="academic-historian"
					value={draft.slug}
				/>
				<span className={styles.hint}>
					Lowercase words joined by dashes; it is the file name and the spawn name.
				</span>
			</label>
			<label className={styles.field}>
				<span>Division</span>
				<input
					list="roster-divisions"
					onChange={(event) => set("division", event.currentTarget.value)}
					value={draft.division}
				/>
				<datalist id="roster-divisions">
					{divisions.map((division) => (
						<option key={division.id} value={division.id} />
					))}
				</datalist>
			</label>
			<label className={styles.field}>
				<span>Name</span>
				<input onChange={(event) => set("name", event.currentTarget.value)} value={draft.name} />
			</label>
			<label className={styles.field}>
				<span>Description</span>
				<input onChange={(event) => set("description", event.currentTarget.value)} value={draft.description} />
			</label>
			<div className={styles.field}>
				<span>Role (model)</span>
				{roles === undefined ? (
					<input
						aria-label="Role"
						onChange={(event) => set("role", event.currentTarget.value)}
						placeholder="role name; leave empty for the default spawn"
						value={draft.role}
					/>
				) : (
					<select
						aria-label="Role"
						onChange={(event) => set("role", event.currentTarget.value)}
						value={draft.role}
					>
						<option value="">default spawn (no role)</option>
						{roles.map((role) => (
							<option key={role.name} value={role.name}>
								{role.name} — {role.model ?? "auto"}
								{role.thinkingLevel === undefined ? "" : ` · ${role.thinkingLevel}`}
								{role.enabled ? "" : " (disabled)"}
							</option>
						))}
					</select>
				)}
				<span className={styles.hint}>
					The person sets roles and models in the Role stats app; this only names the role.
				</span>
			</div>
			<div className={styles.member}>
				<label className={styles.field}>
					<span>Emoji</span>
					<input onChange={(event) => set("emoji", event.currentTarget.value)} value={draft.emoji} />
				</label>
				<label className={styles.field}>
					<span>Color</span>
					<input onChange={(event) => set("color", event.currentTarget.value)} value={draft.color} />
				</label>
			</div>
			<label className={styles.field}>
				<span>Vibe</span>
				<input onChange={(event) => set("vibe", event.currentTarget.value)} value={draft.vibe} />
			</label>
			<label className={styles.field}>
				<span>Persona prompt</span>
				<textarea onChange={(event) => set("body", event.currentTarget.value)} value={draft.body} />
				<span className={styles.hint}>Everything after the frontmatter: the expert's instructions.</span>
			</label>
			{saveError !== undefined && <Text className={styles.error}>{saveError}</Text>}
			<div className={styles.formActions}>
				<button className={styles.button + " " + styles.primary} disabled={busy} type="submit">
					{busy ? "Saving…" : "Save expert"}
				</button>
				<button className={styles.button} onClick={onCancel} type="button">
					Cancel
				</button>
			</div>
		</form>
	);
}

type TeamDraft = {
	id: string;
	name: string;
	description: string;
	tags: string;
	goal: string;
	constraints: string;
	deliveryRequirements: string;
	examples: string;
	coordinatorTemplateId: string;
	role: string;
	body: string;
	members: { expertSlug: string; duty: string; instructions: string }[];
};

const EMPTY_TEAM: TeamDraft = {
	id: "",
	name: "",
	description: "",
	tags: "",
	goal: "",
	constraints: "",
	deliveryRequirements: "",
	examples: "",
	coordinatorTemplateId: "team-coordinator",
	role: "",
	body: "",
	members: [
		{ expertSlug: "", duty: "", instructions: "" },
		{ expertSlug: "", duty: "", instructions: "" },
	],
};

/** The form for one team: a new one, or an existing one loaded by its id. */
function TeamForm({
	edit,
	experts,
	roles,
	onSaved,
	onCancel,
}: {
	readonly edit?: string;
	readonly experts: readonly Expert[];
	readonly roles: readonly RoleInfo[] | undefined;
	readonly onSaved: (catalog: Catalog) => void;
	readonly onCancel: () => void;
}) {
	const [draft, setDraft] = useState<TeamDraft | undefined>(edit === undefined ? EMPTY_TEAM : undefined);
	const [loadingError, setLoadingError] = useState<string | undefined>();
	const [saveError, setSaveError] = useState<string | undefined>();
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		if (edit === undefined) return;
		let live = true;
		fetch(`${TEAM_PATH}?id=${encodeURIComponent(edit)}`, { cache: "no-store" })
			.then(async (response) => {
				if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
				const team = (await response.json()) as Team & { readonly body: string };
				if (!live) return;
				setDraft({
					id: team.id,
					name: team.name,
					description: team.description,
					tags: team.tags.join(", "),
					goal: team.goal,
					constraints: team.constraints,
					deliveryRequirements: team.deliveryRequirements,
					examples: team.examples.join("\n"),
					coordinatorTemplateId: team.coordinatorTemplateId,
					role: team.role ?? "",
					body: team.body,
					members: team.members.map((member) => ({
						expertSlug: member.expertSlug,
						duty: member.duty,
						instructions: member.instructions,
					})),
				});
			})
			.catch((reason) => {
				if (live) setLoadingError(String(reason));
			});
		return () => {
			live = false;
		};
	}, [edit]);

	if (loadingError !== undefined) return <Text className={styles.error}>{loadingError}</Text>;
	if (draft === undefined) return <Text>Loading team…</Text>;

	const set = <K extends keyof TeamDraft>(key: K, value: TeamDraft[K]) =>
		setDraft((previous) => (previous === undefined ? previous : { ...previous, [key]: value }));
	const setMember = (index: number, key: "expertSlug" | "duty" | "instructions", value: string) =>
		setDraft((previous) =>
			previous === undefined
				? previous
				: {
						...previous,
						members: previous.members.map((member, at) => (at === index ? { ...member, [key]: value } : member)),
					},
		);
	const addMember = () =>
		setDraft((previous) =>
			previous === undefined
				? previous
				: { ...previous, members: [...previous.members, { expertSlug: "", duty: "", instructions: "" }] },
		);
	const removeMember = (index: number) =>
		setDraft((previous) =>
			previous === undefined ? previous : { ...previous, members: previous.members.filter((_, at) => at !== index) },
		);

	const save = async (event: { preventDefault(): void }) => {
		event.preventDefault();
		setBusy(true);
		setSaveError(undefined);
		try {
			const payload = {
				id: draft.id,
				name: draft.name,
				description: draft.description,
				tags: draft.tags
					.split(",")
					.map((tag) => tag.trim())
					.filter((tag) => tag !== ""),
				goal: draft.goal,
				constraints: draft.constraints,
				deliveryRequirements: draft.deliveryRequirements,
				examples: draft.examples
					.split("\n")
					.map((example) => example.trim())
					.filter((example) => example !== ""),
				coordinatorTemplateId: draft.coordinatorTemplateId,
				role: draft.role,
				members: draft.members,
				...(draft.body.trim() === "" ? {} : { body: draft.body }),
			};
			const next = await postJson(TEAM_PATH, payload);
			onSaved(next);
		} catch (reason) {
			setSaveError(reason instanceof Error ? reason.message : String(reason));
		} finally {
			setBusy(false);
		}
	};

	return (
		<form className={styles.form} data-roster-team-form onSubmit={(event) => void save(event)}>
			<Text>{edit === undefined ? "New team" : `Edit ${edit}`}</Text>
			<label className={styles.field}>
				<span>Id</span>
				<input
					disabled={edit !== undefined}
					onChange={(event) => set("id", event.currentTarget.value)}
					placeholder="team-research"
					value={draft.id}
				/>
				<span className={styles.hint}>
					team- followed by one lowercase word; it is the file name and the spawn name.
				</span>
			</label>
			<label className={styles.field}>
				<span>Name</span>
				<input onChange={(event) => set("name", event.currentTarget.value)} value={draft.name} />
			</label>
			<label className={styles.field}>
				<span>Description</span>
				<input onChange={(event) => set("description", event.currentTarget.value)} value={draft.description} />
			</label>
			<div className={styles.field}>
				<span>Role (model)</span>
				{roles === undefined ? (
					<input
						aria-label="Role"
						onChange={(event) => set("role", event.currentTarget.value)}
						placeholder="role name; leave empty for the default spawn"
						value={draft.role}
					/>
				) : (
					<select
						aria-label="Role"
						onChange={(event) => set("role", event.currentTarget.value)}
						value={draft.role}
					>
						<option value="">default spawn (no role)</option>
						{roles.map((role) => (
							<option key={role.name} value={role.name}>
								{role.name} — {role.model ?? "auto"}
								{role.thinkingLevel === undefined ? "" : ` · ${role.thinkingLevel}`}
								{role.enabled ? "" : " (disabled)"}
							</option>
						))}
					</select>
				)}
			</div>
			<label className={styles.field}>
				<span>Tags (comma separated, 1 to 3)</span>
				<input onChange={(event) => set("tags", event.currentTarget.value)} value={draft.tags} />
			</label>
			<label className={styles.field}>
				<span>Goal</span>
				<input onChange={(event) => set("goal", event.currentTarget.value)} value={draft.goal} />
			</label>
			<label className={styles.field}>
				<span>Constraints</span>
				<input onChange={(event) => set("constraints", event.currentTarget.value)} value={draft.constraints} />
			</label>
			<label className={styles.field}>
				<span>Delivery requirements</span>
				<input
					onChange={(event) => set("deliveryRequirements", event.currentTarget.value)}
					value={draft.deliveryRequirements}
				/>
			</label>
			<label className={styles.field}>
				<span>Examples (one per line, 1 to 3)</span>
				<textarea
					onChange={(event) => set("examples", event.currentTarget.value)}
					style={{ minHeight: 60 }}
					value={draft.examples}
				/>
			</label>
			<label className={styles.field}>
				<span>Coordinator template id</span>
				<input
					onChange={(event) => set("coordinatorTemplateId", event.currentTarget.value)}
					value={draft.coordinatorTemplateId}
				/>
			</label>
			<Text>Members (2 to 8)</Text>
			{draft.members.map((member, index) => (
				<div className={styles.member} key={`${index}:${member.expertSlug}`}>
					<label className={styles.field}>
						<span>Expert slug</span>
						<input
							list="roster-experts"
							onChange={(event) => setMember(index, "expertSlug", event.currentTarget.value)}
							value={member.expertSlug}
						/>
					</label>
					<label className={styles.field}>
						<span>Duty</span>
						<input
							onChange={(event) => setMember(index, "duty", event.currentTarget.value)}
							value={member.duty}
						/>
					</label>
					<label className={styles.field}>
						<span>Instructions</span>
						<input
							onChange={(event) => setMember(index, "instructions", event.currentTarget.value)}
							value={member.instructions}
						/>
					</label>
					<button
						className={styles.button}
						disabled={draft.members.length <= 2}
						onClick={() => removeMember(index)}
						type="button"
					>
						Remove
					</button>
				</div>
			))}
			<datalist id="roster-experts">
				{experts.map((expert) => (
					<option key={expert.slug} value={expert.slug}>
						{expert.name}
					</option>
				))}
			</datalist>
			<button className={styles.button} disabled={draft.members.length >= 8} onClick={addMember} type="button">
				Add member
			</button>
			<label className={styles.field}>
				<span>Coordination guidance</span>
				<textarea onChange={(event) => set("body", event.currentTarget.value)} value={draft.body} />
				<span className={styles.hint}>Leave empty for the default guidance.</span>
			</label>
			{saveError !== undefined && <Text className={styles.error}>{saveError}</Text>}
			<div className={styles.formActions}>
				<button className={styles.button + " " + styles.primary} disabled={busy} type="submit">
					{busy ? "Saving…" : "Save team"}
				</button>
				<button className={styles.button} onClick={onCancel} type="button">
					Cancel
				</button>
			</div>
		</form>
	);
}

function matches(needle: string, ...fields: readonly string[]): boolean {
	return needle === "" || fields.some((field) => field.toLowerCase().includes(needle));
}
