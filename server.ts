// The roster on the server: at start the bundled personas and teams are copied into the person's Pi folder, read back
// and validated, and the catalog and skills are written. Changes to those files or to the settings rebuild them. The
// page reads the resolved catalog from a public route.

import { watch } from "node:fs";
import { basename, dirname } from "node:path";
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { Http } from "@earendil-works/pi-roam/v1/server";
import { type Catalog, paths, refresh } from "./catalog.ts";
import { CATALOG_PATH } from "./contract.ts";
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
			},
		});
	});
});

/** Rebuilds the catalog and the skills after a change, coalesced; a bad file leaves the last good catalog. */
function watchRoster(): void {
	let timer: NodeJS.Timeout | undefined;
	const schedule = () => {
		if (timer !== undefined) clearTimeout(timer);
		timer = setTimeout(() => {
			timer = undefined;
			try {
				// The watchers cover only experts, teams and the settings file; the catalog write cannot feed itself.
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
	try {
		const settings = paths().settings;
		watch(dirname(settings), (_event, file) => {
			if (file === basename(settings)) schedule();
		});
	} catch {
		// The settings folder may not exist yet.
	}
}
