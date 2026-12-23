// What a reader who cannot add a model key is told when the model a
// conversation would use has none: the sentence, and who lacks the key, for
// the developer's words. The launcher's two places that say it (the connect
// step, when nothing runs, and the line above the box, when only the shown
// model does not) read it here, so they cannot disagree. Apart from
// `ProviderKeyNotice`, which draws it, because the held Send needs the words
// before the notice's chunk loads.

import type { ModelsHubData } from "../models/hub/ModelsHub.js";

/** Who lacks a key: the organization, by its id, or the server's runners. */
export type KeyHolder = { readonly org: string } | "runners";

/** The sentence for a reader who can do nothing about it here. */
export const CANNOT_ANSWER_YET = "This assistant can't answer yet: whoever runs it needs to add a model key.";

/** The sentence for a reader who can pick another model. */
export const PICK_ANOTHER_MODEL = "This model isn't available here. Pick another one.";

/** The model picker's mark on a model that cannot run, for a reader who cannot add its key. */
export const NOT_AVAILABLE_HERE = "Not available here";

/** Who lacks `provider`'s key, as the hub reports it. */
export function keyHolderOf(hub: Pick<ModelsHubData, "org" | "providers">, provider: string): KeyHolder {
  const availability = hub.providers?.find((report) => report.provider === provider)?.availability;
  return availability?.state === "missing" && availability.scope === "runners" ? "runners" : { org: hub.org };
}
