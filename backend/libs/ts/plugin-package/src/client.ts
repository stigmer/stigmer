/**
 * `@stigmer/plugin-package/client`: what every client that installs a
 * plugin does identically.
 *
 * The main entry reads a package; this entry is for the client that holds
 * a tree and must turn it into the push the server expects. Two clients do
 * that today, the CLI from a directory and the console from a marketplace
 * host's file list, and a plugin installed from either must have one
 * digest for one tree, be refused with one sentence for one mistake, and be
 * described in one vocabulary. So the pieces live here, once:
 *
 * - the gitignore-compatible ignore engine and the security defaults
 *   (`ignore/`), pure over the text of the ignore files;
 * - the selection rule (`select.ts`): which files a push carries, in the
 *   order the CLI's original walk produced them;
 * - the archive and its digest (`archive.ts`): the deterministic zip and
 *   the SHA-256 the server records;
 * - the preparation (`prepare.ts`): select, read, refuse, archive, digest,
 *   once, for a tree on disk, on a host, or in a browser's memory;
 * - the eval preparation (`prepare-eval.ts`): an evals/ folder's push,
 *   its run output left out, read as the server reads it, archived, from a
 *   selected folder or a lazily-read one;
 * - the eval push's change (`eval-change.ts`): what a push removes from and
 *   adds to the agent's evals, said before it is sent;
 * - the presentation (`presentation.ts`): a card's face from a listed
 *   tree, reading the entry's manifest and nothing else;
 * - the grammars (`refs.ts`): an install ref and a GitHub marketplace
 *   source, with their refusal sentences;
 * - the built-in sources (`builtin.ts`): the official catalogue and the
 *   three vendors', listed by every client without configuration;
 * - the release predicate (`release.ts`): which server versions the
 *   catalogue is published for;
 * - the re-rooting rule (`reroot.ts`): a zipped folder reads as the folder;
 * - the vocabulary (`vocabulary.ts`): the labels both surfaces print.
 *
 * Nothing here touches the filesystem, the network or any `node:*` module.
 * A client's edge (a directory walk, a fetch, a file pick) produces the
 * candidates and the bytes; this entry decides what becomes of them.
 */

export { DEFAULT_PATTERNS } from "./client/ignore/defaults.js";
export { matchName } from "./client/ignore/match.js";
export {
  type IgnoreSources,
  type MatchReason,
  Matcher,
  Reason,
  REASON_TEXT,
  SOURCE_CLI,
  SOURCE_DEFAULTS,
  SOURCE_GITIGNORE,
  SOURCE_STIGMERIGNORE,
  buildMatcher,
} from "./client/ignore/matcher.js";
export { MatchResult, type Pattern, parsePattern } from "./client/ignore/pattern.js";
export {
  type CandidateFile,
  type PluginSelection,
  type SelectPluginFilesOptions,
  type SelectionStats,
  IGNORE_FILE_NAMES,
  compareWalkOrder,
  selectPluginFiles,
} from "./client/select.js";
export { DETERMINISTIC_ZIP_MTIME, archivePlugin, digestArchive } from "./client/archive.js";
export {
  type LazyCandidate,
  type PrepareArchiveOutcome,
  type PrepareFromTreeOptions,
  type PreparePluginOutcome,
  type PreparedPlugin,
  type SelectTreeOutcome,
  preparePluginArchive,
  preparePluginFromTree,
  selectTreeFromCandidates,
} from "./client/prepare.js";
export {
  EVAL_RESULTS_DIR,
  type PrepareEvalFromTreeOutcome,
  type PrepareEvalOutcome,
  type PreparedEval,
  prepareEvalArchive,
  prepareEvalFromTree,
} from "./client/prepare-eval.js";
export { type EvalHead, type EvalPushChange, evalPushChange, removesCases } from "./client/eval-change.js";
export { readPluginPresentationFromTree } from "./client/presentation.js";
export {
  type BuiltInMarketplace,
  BUILT_IN_MARKETPLACES,
  builtInSourceRefusal,
  isBuiltInMarketplaceName,
} from "./client/builtin.js";
export { isReleaseVersion } from "./client/release.js";
export { rerootSingleDirectory, stripDirectoryPrefix } from "./client/reroot.js";
export {
  type GitHubMarketplaceSource,
  type GitHubSourceOutcome,
  type InstallRef,
  type InstallRefOutcome,
  GITHUB_SOURCE_SHAPE,
  INSTALL_REF_SHAPE,
  OFFICIAL_MARKETPLACE_NAME,
  describeGitHubSource,
  formatInstallRef,
  isOwnerRepo,
  looksLikePath,
  parseGitHubSource,
  parseInstallRef,
} from "./client/refs.js";
export {
  DIALECT_LABELS,
  MARKETPLACE_DIALECT_NAMES,
  describeMarketplaceFile,
  marketplaceChoiceSentence,
  marketplaceFileOffer,
} from "./client/vocabulary.js";
