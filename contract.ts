// The names the server and the page share: the Roster app and the public catalog route. Made by the plugin so both
// import them without a cycle.

import { rosterPlugin } from "./plugin.ts";

/** The Roster app. */
export const RosterApp = rosterPlugin.app("app");

/** Where the page reads the resolved catalog: `/x/ekajaya.roster/catalog`. */
export const CATALOG_PATH = rosterPlugin.route("catalog");
