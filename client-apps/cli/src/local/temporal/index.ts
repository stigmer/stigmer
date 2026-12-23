// Public surface of the Temporal subsystem.

export {
  DEFAULT_TEMPORAL_VERSION,
  TEMPORAL_CHECKSUMS_FILE,
  downloadTemporalCli,
  extractTarEntry,
  installedTemporalVersion,
  temporalArchiveName,
  temporalReleaseAssetUrl,
} from "./download.js";
export { isLikelyTemporal, isOwnTemporal, processCommandLine, type ProcessInspectOptions } from "./inspect.js";
export { TEMPORAL_BIN_ENV, TemporalManager, type TemporalManagerOptions } from "./manager.js";
export { type SupervisedTarget, type SupervisorOptions, TemporalSupervisor } from "./supervisor.js";
