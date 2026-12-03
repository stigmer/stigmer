// The runnable apps beside Stigmer's example agents, each with every file it
// is made of: what `stigmer example get <app>` writes into a person's folder.
// An entry of its own (`@stigmer/examples/apps`), apart from the agents' list
// the React kit bundles, so no page download carries an app's files. The data
// is generated into apps.gen.ts from each app's folder (scripts/generate.mjs).

import { APPS } from "./apps.gen.js";
import type { ExampleApp } from "./types.js";

export { APPS };
export type { ExampleApp, ExampleAppFile } from "./types.js";

/** The app with this id, or undefined. */
export function appById(id: string): ExampleApp | undefined {
  return APPS.find((app) => app.id === id);
}
