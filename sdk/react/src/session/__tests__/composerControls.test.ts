/**
 * Proves `composerControls` (../audience.ts): the one rule for which of its
 * five controls a composer offers. Each control starts from the audience's
 * preset, and the host's switch can only take one away: `false` hides it,
 * `true` or no word leaves the preset. A guest's composer has none of them,
 * and no switch gives one back. The three places that assemble a composer
 * read this answer; their wiring is `audienceWiring.test.tsx`'s.
 */
import { describe, expect, it } from "vitest";
import { composerControls, type ComposerControl, type ComposerControls, type SessionAudience } from "../audience";

const CONTROLS: readonly ComposerControl[] = ["interactionModePicker", "modelSelector", "workspace", "files", "runSettings"];

const EVERY: ComposerControls = {
  interactionModePicker: true,
  modelSelector: true,
  workspace: true,
  files: true,
  runSettings: true,
};

const NONE: ComposerControls = {
  interactionModePicker: false,
  modelSelector: false,
  workspace: false,
  files: false,
  runSettings: false,
};

/** Each audience's composer when the host says nothing. */
const PRESETS: readonly (readonly [SessionAudience, ComposerControls])[] = [
  ["integrator", EVERY],
  ["endUser", EVERY],
  // An observer is never drawn a composer; its row keeps the table whole.
  ["observer", EVERY],
  ["guest", NONE],
];

describe("composerControls", () => {
  it.each(PRESETS)("%s: offers its preset when the host says nothing", (audience, preset) => {
    expect(composerControls(audience)).toEqual(preset);
    expect(composerControls(audience, {})).toEqual(preset);
  });

  it.each(PRESETS)("%s: a host's true leaves the preset as it is", (audience, preset) => {
    expect(composerControls(audience, EVERY)).toEqual(preset);
  });

  describe.each(PRESETS)("%s: each switch set to false takes its own control away and no other", (audience, preset) => {
    it.each(CONTROLS)("%s", (control) => {
      expect(composerControls(audience, { [control]: false })).toEqual({ ...preset, [control]: false });
    });
  });

  it("the handover's chat: every switch off leaves an app's users a message box and Send", () => {
    expect(composerControls("endUser", NONE)).toEqual(NONE);
  });

  it.each(CONTROLS)("a guest never gets %s back, whatever the host says", (control) => {
    expect(composerControls("guest", { [control]: true })[control]).toBe(false);
    expect(composerControls("guest", EVERY)).toEqual(NONE);
  });
});
