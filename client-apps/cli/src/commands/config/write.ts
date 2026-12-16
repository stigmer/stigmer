// Config writes require the saved settings because standalone mode loads
// defaults, which would otherwise overwrite any settings on disk.

import { UsageError } from "../../errors/index.js";
import { isStandalone } from "../../runtime.js";

export function refuseStandaloneWrite(): void {
  if (isStandalone()) {
    throw new UsageError(
      "--standalone ignores the config file, so there is no configuration to change.\n\n" +
        "Run without --standalone to change the saved configuration.",
    );
  }
}
