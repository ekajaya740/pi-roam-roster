// The names the server and the page share: the Roster app, the public catalog route and the write routes. Made by the
// plugin so both import them without a cycle.

import { rosterPlugin } from "./plugin.ts";

/** The Roster app. */
export const RosterApp = rosterPlugin.app("app");

/** Where the page reads the resolved catalog: `/x/ekajaya.roster/catalog`. */
export const CATALOG_PATH = rosterPlugin.route("catalog");

/** Where the Roster app saves an expert: `POST` a PersonaDraft as JSON, answers the refreshed catalog. */
export const EXPERT_PATH = rosterPlugin.route("expert");

/** Where the Roster app saves a team: `POST` a TeamDraft as JSON, answers the refreshed catalog. */
export const TEAM_PATH = rosterPlugin.route("team");
