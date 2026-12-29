// The plugin's texts people read: the app's title, in English and German.

import { rosterPlugin } from "./plugin.ts";

export const messages = rosterPlugin.messages({
	en: { app: "Roster" },
	de: { app: "Roster" },
});
