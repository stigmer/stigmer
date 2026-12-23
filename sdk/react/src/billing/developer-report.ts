// The developer's words for a refusal their app's user reads in plain
// words: written to the browser's console once per cause in a page, as the
// kit reports a chat that could not start (`reportSetupFailure`). The
// reader's notice says only that the assistant can't answer, so the
// developer hears why here.

const reported = new Set<string>();

/** Writes `message` to the browser's console as `Stigmer: …`, once in a page. */
export function reportToDeveloper(message: string): void {
  if (reported.has(message)) return;
  reported.add(message);
  console.error(`Stigmer: ${message}`);
}
