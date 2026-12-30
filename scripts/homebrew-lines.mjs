/**
 * The words we print for Homebrew users, in one place: the install line or
 * lines, and the upgrade line. Every page, prompt, skill and release note that
 * prints a Homebrew command for Stigmer copies these exactly, and
 * test/install/printed-lines.test.mjs fails on a copy that drifts.
 * test/install/smoke-homebrew.mjs runs exactly these lines on a clean macOS
 * runner's current Homebrew, in the gate when this file changes and daily
 * after the tap's reconcile (ci.homebrew-install.yaml), because a Homebrew
 * release once changed what a tap install needs and the line we printed broke
 * with no signal.
 *
 * A pure module, with no imports, so a script, a node:test file and a
 * bundled test can all read it. The formula itself is rendered by
 * scripts/homebrew-formula.mjs.
 */

/** The formula, named with its tap. A short name gets no tap trust from Homebrew. */
export const HOMEBREW_FORMULA = "stigmer/tap/stigmer";

/** The install, as lines a reader runs in order. */
export const HOMEBREW_INSTALL = Object.freeze([`brew install ${HOMEBREW_FORMULA}`]);

/** The install as one line, the form prose and the coding-agent prompt carry. */
export const HOMEBREW_INSTALL_INLINE = HOMEBREW_INSTALL.join(" && ");

/**
 * The upgrade line for a Mac that already installed from the tap. Named with
 * its tap: a Mac that tapped stigmer/tap before Homebrew 6 holds an untrusted
 * tap, and `brew upgrade stigmer` is refused there ("Refusing to load formula
 * stigmer/tap/stigmer from untrusted tap"), while the qualified name trusts
 * this one formula.
 */
export const HOMEBREW_UPGRADE = `brew upgrade ${HOMEBREW_FORMULA}`;
