// Public surface of the CLI output module.

export {
  type CommandClass,
  type OutputFlags,
  type OutputFormat,
  resolveFormat,
  supportedFormats,
} from "./format.js";
export {
  protoToJsonValue,
  renderProtoJson,
  renderProtoListJson,
  renderProtoListYaml,
  renderProtoYaml,
} from "./proto.js";
export { renderYaml } from "./yaml.js";
export {
  renderEmpty,
  renderTable,
  type TableOptions,
  terminalWidth,
  type TerminalStream,
} from "./table.js";
export {
  CommandResult,
  type KeyValue,
  renderResult,
  renderValue,
  type ResultStatus,
  type ResultStreams,
  resultToHuman,
  resultToJson,
  resultToQuiet,
  Section,
} from "./command-result.js";
export { ndjsonLine, writeNdjson } from "./ndjson.js";
export { shouldColorize, type Styler, styler } from "./style.js";
