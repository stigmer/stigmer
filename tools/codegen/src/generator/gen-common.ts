// Shared infrastructure for the Stage 2 emitters: service-schema types,
// naming helpers, the TS import tracker, schema-directory discovery, and
// the Go-style string quoting (strconv.Quote) the emitted code embeds.

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { goTrimSpace } from "../internalcomment/internalcomment.js";
import type { FieldSchema, SpecSchema, TypeSchema } from "./schema.js";
import { readDirSorted } from "./schema.js";

// ---------------------------------------------------------------------
// Service schema JSON shape (services/*.json)
// ---------------------------------------------------------------------

/**
 * Service packages that are not kinds: shared types, and services that
 * manage no resource (search across kinds; the token service). The
 * per-kind emitters skip them; a hand-written SDK module serves each
 * service (search, tokens).
 */
export const NON_KIND_PACKAGES: ReadonlySet<string> = new Set([
  "commons",
  "search",
  "token",
]);

export interface ServiceSchemaFile {
  resource: string;
  package: string;
  goImportPath: string;
  services: ServiceDefinition[];
  methodTypes?: TypeSchema[];
  enumTypes?: EnumSchema[];
  resourceDescription?: string;
  statusType?: TypeSchema;
  statusNestedTypes?: TypeSchema[];
}

export interface ServiceDefinition {
  name: string;
  role: string;
  protoFile?: string;
  methods: MethodSchema[];
}

export interface MethodSchema {
  name: string;
  inputType: string;
  inputFullType: string;
  outputType: string;
  outputFullType: string;
  serverStreaming?: boolean;
  clientStreaming?: boolean;
  description?: string;
}

export interface EnumSchema {
  name: string;
  description: string;
  protoType: string;
  values: EnumValueSchema[] | null;
}

export interface EnumValueSchema {
  name: string;
  number: number;
  description: string;
}

// ---------------------------------------------------------------------
// Go-parity string helpers
// ---------------------------------------------------------------------

/**
 * Go's strconv.Quote (the %q verb): double-quoted string with backslash
 * escapes. Matches Go byte-for-byte for the printable-ASCII + common
 * whitespace content that flows through the generators; control characters
 * use Go's \xNN form (not JSON's \uNNNN).
 */
export function goQuote(s: string): string {
  let out = '"';
  for (const ch of s) {
    const code = ch.codePointAt(0)!;
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (code === 0x07) out += "\\a";
    else if (code === 0x08) out += "\\b";
    else if (code === 0x0b) out += "\\v";
    else if (code === 0x0c) out += "\\f";
    else if (code < 0x20 || code === 0x7f) out += "\\x" + code.toString(16).padStart(2, "0");
    else out += ch;
  }
  return out + '"';
}

/** Port of sanitizeDescription: newlines → spaces, collapse runs, trim. */
export function sanitizeDescription(desc: string): string {
  desc = desc.replaceAll("\n", " ").replaceAll("\r", " ");
  while (desc.includes("  ")) {
    desc = desc.replaceAll("  ", " ");
  }
  return goTrimSpace(desc);
}

export function lowerFirst(s: string): string {
  if (s.length === 0) return s;
  return s.slice(0, 1).toLowerCase() + s.slice(1);
}

/** Port of toPascalCase (snake_case → PascalCase, rest of parts unchanged). */
export function toPascalCase(s: string): string {
  const parts = s.split("_");
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].length > 0) {
      parts[i] = parts[i].slice(0, 1).toUpperCase() + parts[i].slice(1);
    }
  }
  return parts.join("");
}

/**
 * The indefinite article before a resource's name in emitted prose: "an"
 * before a vowel ("an Organization", "an Agent Instance"), else "a".
 */
export function indefiniteArticle(name: string): string {
  if (name.length === 0) return "a";
  switch (name[0].toLowerCase()) {
    case "a":
    case "e":
    case "i":
    case "o":
    case "u":
      return "an";
    default:
      return "a";
  }
}

/** Port of singularize (PascalCase plural → singular). */
export function singularize(name: string): string {
  if (name.endsWith("ies")) return name.slice(0, -3) + "y";
  if (name.endsWith("ses")) return name.slice(0, -2);
  if (name.endsWith("s") && !name.endsWith("ss")) return name.slice(0, -1);
  return name;
}

/** Port of pascalToSnake (ASCII uppercase boundaries). */
export function pascalToSnake(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (i > 0 && ch >= "A" && ch <= "Z") out += "_";
    out += ch.toLowerCase();
  }
  return out;
}

export function isSpecialType(name: string): boolean {
  return name === "ApiResourceReference";
}

export function isEmptyType(fullType: string): boolean {
  return fullType === "google.protobuf.Empty";
}

export function isIDType(typeName: string): boolean {
  return typeName.endsWith("Id") || typeName.endsWith("ID");
}

/**
 * An update RPC's input (AIP-134): Update<Kind>Input, the resource named
 * by its metadata.id and the update_mask naming the fields it changes.
 * Every SDK emits it as an update that takes the resource and the paths.
 */
export function isUpdateInputType(typeName: string, resourceType: string): boolean {
  return typeName === `Update${resourceType}Input`;
}

/** A paged list RPC and the message type of the entries it pages. */
export interface PagedList {
  /** The entries' message type, short name (`Routine`, `RoutineFire`). */
  readonly entryType: string;
  /** The entries' fully-qualified proto type. */
  readonly entryFullType: string;
}

/**
 * Whether a method is a paged list in the one list shape every list takes:
 * its request carries `page_size` and `page_token`, its response a
 * repeated message `entries` and `next_page_token`. Every SDK emits a page
 * iterator beside such a method. Read from the method's own types, so a
 * list that does not take the shape (a capped window, an event cursor) is
 * left as a plain call.
 */
export function pagedListOf(schema: ServiceSchemaFile, m: MethodSchema): PagedList | undefined {
  if (m.serverStreaming === true || m.clientStreaming === true) return undefined;
  const types = schema.methodTypes ?? [];
  const input = types.find((t) => t.protoType === m.inputFullType);
  const output = types.find((t) => t.protoType === m.outputFullType);
  if (input === undefined || output === undefined) return undefined;
  const has = (t: TypeSchema, field: string, kind: string): boolean =>
    t.fields.some((f) => f.protoField === field && f.type.kind === kind);
  if (!has(input, "page_size", "int32") || !has(input, "page_token", "string")) return undefined;
  if (!has(output, "next_page_token", "string")) return undefined;
  const entries = output.fields.find((f) => f.protoField === "entries");
  const elem = entries?.type.kind === "array" ? entries.type.elementType : undefined;
  if (elem?.kind !== "message" || elem.messageType === undefined || elem.messageType === "") return undefined;
  const pkg = m.outputFullType.slice(0, m.outputFullType.lastIndexOf("."));
  return { entryType: elem.messageType, entryFullType: pkg + "." + elem.messageType };
}

/**
 * SDK method names for RPCs whose name another service of the same client
 * already uses: one client serves every service of a resource package, so
 * two services' `list` would collide on the client. The RPC keeps its name
 * on the wire; only the SDK method is renamed. Keyed by `Service.Method`.
 */
const SDK_METHOD_RENAMES: ReadonlyMap<string, string> = new Map([
  ["ChannelConversationQueryController.List", "ListConversations"],
]);

/** The method's name on its SDK client (PascalCase, as in the schema). */
export function sdkMethodName(svc: ServiceDefinition, m: MethodSchema): string {
  return SDK_METHOD_RENAMES.get(svc.name + "." + m.name) ?? m.name;
}

/**
 * Refuses a schema whose client would hold two methods of one name (or a
 * method named like another's page iterator), so a collision fails the
 * generator with the services named instead of the SDK's compiler.
 */
export function assertUniqueSdkMethodNames(schema: ServiceSchemaFile): void {
  const owner = new Map<string, string>();
  const claim = (name: string, by: string): void => {
    const prior = owner.get(name);
    if (prior !== undefined) {
      throw new Error(
        `${schema.resource}: ${by} and ${prior} both become the SDK method ${name}; name one in SDK_METHOD_RENAMES (gen-common.ts)`,
      );
    }
    owner.set(name, by);
  };
  for (const svc of schema.services) {
    for (const m of svc.methods) {
      const name = sdkMethodName(svc, m);
      claim(name, `${svc.name}.${m.name}`);
      if (pagedListOf(schema, m) !== undefined) claim(pageIteratorName(name), `${svc.name}.${m.name}'s page iterator`);
    }
  }
}

/** The page iterator's method name beside a paged list (`List` → `ListAll`). */
export function pageIteratorName(methodName: string): string {
  return methodName + "All";
}

// The repository's apis directory, found from this module's own place in
// the tree so a generator run from any directory (a test, a make target)
// reads the same protos.
const repoApisDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../apis");

/**
 * The `.proto` file that declares a top-level message, as a path under
 * `apis/`, found by scanning its package's directory: the service schema
 * carries the files of method types only, and an entry type need not be
 * one.
 */
export function protoFileOfMessage(fullType: string): string {
  const idx = fullType.lastIndexOf(".");
  const pkgPath = fullType.slice(0, idx).replaceAll(".", "/");
  const needle = new RegExp("^message " + fullType.slice(idx + 1) + " \\{", "m");
  for (const e of readDirSorted(path.join(repoApisDir, pkgPath))) {
    if (e.isDirectory() || !e.name.endsWith(".proto")) continue;
    if (needle.test(fs.readFileSync(path.join(repoApisDir, pkgPath, e.name), "utf8"))) {
      return path.posix.join("apis", pkgPath, e.name);
    }
  }
  throw new Error(`no .proto under apis/${pkgPath} declares message ${fullType}`);
}

/** Port of protoTypeName: final segment of a fully-qualified proto type. */
export function protoTypeName(protoType: string): string {
  const parts = protoType.split(".");
  return parts[parts.length - 1];
}

/**
 * Go import path for a proto type's package under the given module prefix
 * (port of protoTypeToGoImportPath).
 */
export function protoTypeToGoImportPath(protoType: string, prefix: string): string {
  const parts = protoType.split(".");
  if (parts.length < 4) return "";
  return prefix + "/" + parts.slice(0, -1).join("/");
}

/**
 * Go package alias for a proto type (port of protoTypeToPackageAlias):
 * "ai.stigmer.agentic.agent.v1.X" → "agentv1";
 * "ai.stigmer.commons.apiresource.X" → "apiresource".
 */
export function protoTypeToPackageAlias(protoType: string): string {
  const parts = protoType.split(".");
  if (parts.length < 4) return "";
  if (parts.length >= 5 && parts[parts.length - 2].startsWith("v")) {
    return parts[parts.length - 3] + parts[parts.length - 2];
  }
  return parts[parts.length - 2];
}

/** Go proto struct field name (port of goProtoFieldName, with overrides). */
export function goProtoFieldName(protoField: string): string {
  const parts = protoField.split("_");
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.length > 0) {
      parts[i] = p.slice(0, 1).toUpperCase() + p.slice(1);
    }
    switch (p.toLowerCase()) {
      case "url":
        parts[i] = "Url";
        break;
      case "id":
        parts[i] = "Id";
        break;
      case "md":
        parts[i] = "Md";
        break;
      case "usd":
        parts[i] = "Usd";
        break;
    }
  }
  return parts.join("");
}

/** Proto package of a fully-qualified type (all but the final segment). */
export function tsProtoPkg(protoType: string): string {
  const parts = protoType.split(".");
  if (parts.length < 2) return protoType;
  return parts.slice(0, -1).join(".");
}

// ---------------------------------------------------------------------
// TS naming helpers
// ---------------------------------------------------------------------

/** "ai.stigmer.agentic.agent.v1" → "@stigmer/apis/ai/stigmer/agentic/agent/v1". */
export function deriveTSImportBase(pkg: string): string {
  return "@stigmer/apis/" + pkg.replaceAll(".", "/");
}

/** snake_case → camelCase (first part unchanged). */
export function tsProtoFieldName(protoField: string): string {
  const parts = protoField.split("_");
  for (let i = 1; i < parts.length; i++) {
    if (parts[i].length > 0) {
      parts[i] = parts[i].slice(0, 1).toUpperCase() + parts[i].slice(1);
    }
  }
  return parts.join("");
}

const TS_CLIENT_FIELD_NAMES = new Map<string, string>([
  ["federationissuer", "federationIssuer"],
  ["identityaccount", "identityAccount"],
  ["apikey", "apiKey"],
]);

export function tsClientFieldName(resource: string): string {
  return TS_CLIENT_FIELD_NAMES.get(resource) ?? resource;
}

/** "apis/.../spec.proto" → "spec_pb". */
export function tsProtoFileToSuffix(protoFile: string): string {
  const base = path.basename(protoFile);
  const name = base.endsWith(".proto") ? base.slice(0, -".proto".length) : base;
  return name + "_pb";
}

export function tsServiceImportSuffix(svc: ServiceDefinition): string {
  if (svc.protoFile !== undefined && svc.protoFile !== "") {
    return tsProtoFileToSuffix(svc.protoFile);
  }
  return svc.role + "_pb";
}

// Root of the proto API definitions; the enum.proto existence probe below
// is CWD-relative, so the generator must run from the repo root (as the Go
// generator did).
export const tsApisDir = "apis";

/**
 * Resolve the import for an enum type: enum_pb when the package has a
 * dedicated enum.proto on disk, spec_pb otherwise.
 */
export function tsResolveEnumImport(enumFullType: string): [importFrom: string, enumName: string] {
  const parts = enumFullType.split(".");
  const enumName = parts[parts.length - 1];
  const enumPkg = parts.slice(0, -1).join(".");
  const importBase = deriveTSImportBase(enumPkg);

  let suffix = "spec_pb";
  const pkgPath = enumPkg.replaceAll(".", "/");
  if (fs.existsSync(path.join(tsApisDir, pkgPath, "enum.proto"))) {
    suffix = "enum_pb";
  }
  return [importBase + "/" + suffix, enumName];
}

// Root of the generated protobuf-es TypeScript stubs, scanned to find an
// enum's actual _pb file when it lives in a file the package heuristic
// cannot infer.
export const tsStubsDir = "apis/stubs/ts";

/**
 * Resolve an enum import by scanning the generated stubs for the
 * `export enum <Name>` declaration; falls back to the package heuristic.
 */
export function tsResolveEnumImportSmart(enumFullType: string): [importFrom: string, enumName: string] {
  const parts = enumFullType.split(".");
  const enumName = parts[parts.length - 1];
  const pkg = parts.slice(0, -1).join(".");
  const pkgPath = pkg.replaceAll(".", "/");
  const dir = path.join(tsStubsDir, pkgPath);

  let entries: fs.Dirent[];
  try {
    entries = readDirSorted(dir);
  } catch {
    return tsResolveEnumImport(enumFullType);
  }
  const needle = "export enum " + enumName;
  for (const e of entries) {
    if (e.isDirectory() || !e.name.endsWith("_pb.ts")) continue;
    let text: string;
    try {
      text = fs.readFileSync(path.join(dir, e.name), "utf8");
    } catch {
      continue;
    }
    const idx = text.indexOf(needle);
    if (idx < 0) continue;
    // Confirm a real declaration boundary, not a longer shared prefix.
    const next = idx + needle.length;
    if (next < text.length && (text[next] === " " || text[next] === "{" || text[next] === "\n")) {
      const suffix = e.name.slice(0, -".ts".length);
      return [deriveTSImportBase(pkg) + "/" + suffix, enumName];
    }
  }
  return tsResolveEnumImport(enumFullType);
}

export function isCommonsType(fullType: string): boolean {
  return fullType.startsWith("ai.stigmer.commons.");
}

const COMMONS_TYPE_FILES = new Map<string, string>([
  ["ApiResourceAuditActor", "status_pb"],
  ["ApiResourceAudit", "status_pb"],
  ["ApiResourceMetadata", "metadata_pb"],
]);

export function tsResolveCommonsImport(typeName: string, fullType: string): string {
  const parts = fullType.split(".");
  const typePkg = parts.slice(0, -1).join(".");
  const importBase = deriveTSImportBase(typePkg);
  const file = COMMONS_TYPE_FILES.get(typeName);
  return file !== undefined ? importBase + "/" + file : importBase + "/io_pb";
}

export function tsMethodName(name: string): string {
  if (name.length === 0) return name;
  return name.slice(0, 1).toLowerCase() + name.slice(1);
}

/** Quote an object key only when it is not a valid bare identifier. */
export function tsObjectKey(k: string): string {
  for (let i = 0; i < k.length; i++) {
    const r = k[i];
    const ok =
      r === "_" ||
      (r >= "a" && r <= "z") ||
      (r >= "A" && r <= "Z") ||
      (i > 0 && r >= "0" && r <= "9");
    if (!ok) return goQuote(k);
  }
  return k;
}

export function tsMemberAccess(k: string): string {
  return tsObjectKey(k) === k ? k : "[" + goQuote(k) + "]";
}

/** proto3 optional synthetic oneofs are prefixed with "_". */
export function isSyntheticOneof(group: string): boolean {
  return group.startsWith("_");
}

/** Whether a field is a member of a real (declared) oneof. */
export function isRealOneofMember(f: FieldSchema): boolean {
  const group = f.oneofGroup ?? "";
  return group !== "" && !isSyntheticOneof(group);
}

/**
 * The order an emitter that assigns fields one after another (the last
 * assignment to a oneof holds it) walks `fields` in, so that every SDK
 * agrees with the TypeScript input on an input that sets several members
 * of one oneof: the first-declared member the caller set wins. Each real
 * oneof's members keep their positions among the other fields, in reverse
 * declaration order; every other field keeps its place.
 */
export function firstMemberWinsOrder(fields: readonly FieldSchema[]): FieldSchema[] {
  const membersByGroup = new Map<string, FieldSchema[]>();
  for (const f of fields) {
    if (isRealOneofMember(f)) {
      const group = f.oneofGroup ?? "";
      membersByGroup.set(group, [...(membersByGroup.get(group) ?? []), f]);
    }
  }
  const reversed = new Map<string, FieldSchema[]>();
  for (const [group, members] of membersByGroup) {
    reversed.set(group, [...members].reverse());
  }
  return fields.map((f) => (isRealOneofMember(f) ? reversed.get(f.oneofGroup ?? "")!.shift()! : f));
}

/**
 * Whether a field is a proto3 `optional` scalar, one with explicit presence:
 * unset and zero differ on the wire (an absent limit is no limit, while a
 * clone depth of 0 asks for the full history). An SDK input keeps that
 * difference: a field the caller never set stays unset, and a value the
 * caller set is sent, zero included.
 */
export function hasExplicitPresence(f: FieldSchema): boolean {
  if (!isSyntheticOneof(f.oneofGroup ?? "")) return false;
  switch (f.type.kind) {
    case "string":
    case "int32":
    case "uint32":
    case "int64":
    case "bool":
    case "float":
    case "double":
      return true;
    default:
      // bytes is left out: its emitters have no presence branch yet, and an
      // optional bytes field keeps the plain path until one is written.
      return false;
  }
}

/**
 * Whether a Go input holds an optional scalar behind a pointer, so nil is
 * unset and a zero the caller set is sent. A string stays a plain value: the
 * one in the contract (a routine's `cron`) is refused when empty, so "" can
 * only mean unset.
 */
export function isGoPresencePointer(f: FieldSchema): boolean {
  return hasExplicitPresence(f) && f.type.kind !== "string";
}

/**
 * Whether a field is a boolean or numeric member of a real oneof: a member
 * whose zero is a value the caller means (a thumbs-down `false`, a score of
 * 0), so an input that read zero as unset would drop it and leave the oneof
 * empty. Such a member carries its presence as an optional scalar does
 * (hasExplicitPresence): unset when the caller never set it, sent whenever
 * they did. A string member keeps "" as unset, as every input's string
 * oneof members always have (a run's `session_id`): no oneof in the
 * contract means anything by an empty string.
 */
export function isValuedOneofScalar(f: FieldSchema): boolean {
  if (!isRealOneofMember(f)) return false;
  switch (f.type.kind) {
    case "int32":
    case "uint32":
    case "int64":
    case "bool":
    case "float":
    case "double":
      return true;
    default:
      return false;
  }
}

// ---------------------------------------------------------------------
// TS import tracking (port of tsImportSet)
// ---------------------------------------------------------------------

interface TsImport {
  values: string[];
  typeValues: string[];
}

export class TsImportSet {
  private readonly imports = new Map<string, TsImport>();

  addValue(from: string, name: string): void {
    let imp = this.imports.get(from);
    if (imp === undefined) {
      imp = { values: [], typeValues: [] };
      this.imports.set(from, imp);
    }
    if (imp.values.includes(name)) return;
    imp.values.push(name);
  }

  addType(from: string, name: string): void {
    let imp = this.imports.get(from);
    if (imp === undefined) {
      imp = { values: [], typeValues: [] };
      this.imports.set(from, imp);
    }
    if (imp.values.includes(name) || imp.typeValues.includes(name)) return;
    imp.typeValues.push(name);
  }

  /**
   * Emit import lines: module specifiers sorted lexically, names within a
   * module in insertion order (values first, then type imports) — the exact
   * ordering baked into the committed files.
   */
  emit(buf: string[]): void {
    const sources = [...this.imports.keys()].sort();
    for (const from of sources) {
      const imp = this.imports.get(from)!;
      const parts = [...imp.values, ...imp.typeValues.map((v) => "type " + v)];
      if (parts.length === 0) continue;
      buf.push(`import { ${parts.join(", ")} } from ${goQuote(tsModuleSpecifier(from))};\n`);
    }
    buf.push("\n");
  }
}

// Relative specifiers get an explicit ".js" extension so the generated ESM
// resolves under plain Node; package specifiers pass through.
export function tsModuleSpecifier(from: string): string {
  if (from.startsWith("./") || from.startsWith("../")) {
    if (!from.endsWith(".js")) return from + ".js";
  }
  return from;
}

// ---------------------------------------------------------------------
// Schema-directory loading (the port of Generator.loadSchemas)
// ---------------------------------------------------------------------

/** Port of the Generator schema loader for one resource directory. */
export interface LoadedSchemas {
  schemaDir: string;
  specs: SpecSchema[];
  sharedTypes: TypeSchema[];
}

function extractDomainFromProtoType(protoType: string): string {
  const parts = protoType.split(".");
  if (parts.length >= 3 && parts[0] === "ai" && parts[1] === "stigmer") {
    return parts[2];
  }
  return "unknown";
}

export function loadResourceSchemas(schemaDir: string): LoadedSchemas {
  const loaded: LoadedSchemas = { schemaDir, specs: [], sharedTypes: [] };

  for (const entry of readDirSorted(schemaDir)) {
    if (entry.isDirectory() || !entry.name.endsWith(".json")) continue;
    loaded.specs.push(JSON.parse(fs.readFileSync(path.join(schemaDir, entry.name), "utf8")) as SpecSchema);
  }

  const loadedTypes = new Set<string>();
  const typesDir = path.join(schemaDir, "types");
  if (fs.existsSync(typesDir)) {
    for (const entry of readDirSorted(typesDir)) {
      if (entry.isDirectory() || !entry.name.endsWith(".json")) continue;
      const schema = JSON.parse(fs.readFileSync(path.join(typesDir, entry.name), "utf8")) as TypeSchema;
      if (loadedTypes.has(schema.name)) continue;
      loadedTypes.add(schema.name);
      schema.domain = extractDomainFromProtoType(schema.protoType);
      loaded.sharedTypes.push(schema);
    }
  }

  if (loaded.specs.length === 0 && loaded.sharedTypes.length === 0) {
    throw new Error(`no schemas found in ${schemaDir}`);
  }
  return loaded;
}
