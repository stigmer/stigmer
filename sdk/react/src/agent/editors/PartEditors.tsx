"use client";

/**
 * The agent's Skills, Plugins and Subagents editors: each the search list
 * (`PartPicker`) over the organization's own list read, and under it what
 * the list can't hold.
 *
 * - Skills: Upload opens the Skills page's own `SkillUploader` in a
 *   pop-up, both its steps unchanged; once pushed, the skill is added to
 *   the agent. Shown to whoever may create a skill.
 * - Plugins: Upload opens the Plugins page's own `PluginUploader` in a
 *   pop-up, and Marketplace opens the host's Marketplace. Installing is an
 *   admin's act (`can_create_plugin`), so others see neither.
 * - Subagents: the agent itself is never offered (the server refuses it),
 *   and the list holds at most `MAX_SUBAGENTS`.
 *
 * One component each: a change to an uploader reaches both places. Each
 * pick writes the whole list back: a kept reference goes by the id it
 * holds with its pin (`keptReference`), a new one by its id with no pin.
 * A reference to another organization's part the list doesn't show leads
 * the list, named as the agent page names it, On this agent with Remove.
 *
 * Pinned by `__tests__/PartEditors.uploads.test.tsx` (the uploaders),
 * `../__tests__/AgentDetailView.pluginParts.test.tsx` and
 * `../__tests__/AgentDetailView.subagents.test.tsx` (the lists).
 */

import { useState, type ReactNode } from "react";
import { create } from "@bufbuild/protobuf";
import { ApiResourceKind } from "@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb";
import { Plus } from "lucide-react";
import type { Skill } from "@stigmer/apis/ai/stigmer/agentic/skill/v1/api_pb";
import type { ApiResourceReference } from "@stigmer/apis/ai/stigmer/commons/apiresource/io_pb";
import {
  SearchResultSchema,
  type SearchResult,
} from "@stigmer/apis/ai/stigmer/search/v1/io_pb";
import type { ResourceRef } from "@stigmer/client";
import {
  useAgentSearch,
  type UseResourceSearchReturn,
} from "@stigmer/react-core";
import { Button } from "../../button/Button.js";
import { LinkButton, type RenderLink } from "../../button/LinkButton.js";
import {
  DialogBody,
  DialogHeader,
  DialogShell,
} from "../../internal/DialogShell.js";
import { keptReference } from "../../internal/kept-reference.js";
import { useOrganization } from "../../organization/useOrganization.js";
import { useQualifiedSlug } from "../../organization/useOrgRefs.js";
import { isFromOtherOrg, referenceLabel } from "../overview/references.js";
import { PluginUploader } from "../../plugin/PluginUploader.js";
import { useCanCreatePlugin } from "../../plugin/useCanCreatePlugin.js";
import { usePluginSearch } from "../../plugin/usePluginSearch.js";
import type { InstallPluginOutcome } from "../../plugin/useInstallPlugin.js";
import { SkillUploader } from "../../skill/SkillUploader.js";
import { useCanCreateSkill } from "../../skill/useCanCreateSkill.js";
import { useSkillSearch } from "../../skill/useSkillSearch.js";
import { MAX_SUBAGENTS } from "../subagent-limit.js";
import type { SaveTrouble } from "./EditorFoot.js";
import { PartPicker } from "./PartPicker.js";

/** What every one of these editors is given by the agent's page. */
export interface PartEditorProps {
  /** The agent's organization id: whose list is searched, where an upload goes. */
  readonly org: string;
  /** The agent's name, for the upload pop-up's line. */
  readonly agentName: string;
  /** The references stored on the agent, in order. */
  readonly refs: readonly ApiResourceReference[];
  /** Saves the whole list. Resolves to whether it saved. */
  readonly save: (refs: ResourceRef[]) => Promise<boolean>;
  readonly busy: boolean;
  readonly trouble?: SaveTrouble | null;
  readonly onDone: () => void;
}

/** Whether a stored reference names this search result: by id, else by organization and slug. */
export function refersTo(
  ref: ApiResourceReference,
  result: SearchResult,
  agentOrg: string,
): boolean {
  if (ref.id !== "" && result.id !== "") return ref.id === result.id;
  return ref.slug === result.slug && (ref.org || agentOrg) === result.org;
}

/**
 * The agent's references to another organization's parts that the list
 * doesn't show, as rows: named as the agent page names them, each On this
 * agent, so it can be removed here.
 */
function useElsewhere(
  props: PartEditorProps,
  search: UseResourceSearchReturn,
  kind: ApiResourceKind,
): SearchResult[] {
  const qualifiedSlug = useQualifiedSlug();
  return props.refs
    .filter(
      (ref) =>
        isFromOtherOrg(ref, props.org) &&
        !search.results.some((result) => refersTo(ref, result, props.org)),
    )
    .map((ref) =>
      create(SearchResultSchema, {
        id: ref.id,
        org: ref.org,
        slug: ref.slug,
        name: referenceLabel(kind, ref, props.org, qualifiedSlug),
      }),
    );
}

/** The list's three writes: the stored list, plus one, or less one. */
function listWrites(
  props: PartEditorProps,
  pinNew: (ref: ResourceRef) => ResourceRef = (ref) => ref,
) {
  const kept = () => props.refs.map((ref) => keptReference(ref));
  return {
    isOn: (result: SearchResult) =>
      props.refs.some((ref) => refersTo(ref, result, props.org)),
    add: (target: {
      readonly org: string;
      readonly slug: string;
      readonly id: string;
    }) => props.save([...kept(), pinNew(keptReference(target))]),
    remove: (result: SearchResult) =>
      props.save(
        props.refs
          .filter((ref) => !refersTo(ref, result, props.org))
          .map((ref) => keptReference(ref)),
      ),
  };
}

/** The "Not in the list?" line under a list, and its acts. */
function NotInList({
  words,
  children,
}: {
  readonly words: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-2 stg:border-t stg:border-border stg:pt-3">
      <p className="stg:m-0 stg:min-w-0 stg:flex-1 stg:text-sm">
        <span className="stg:font-medium stg:text-foreground">
          Not in the list?
        </span>{" "}
        <span className="stg:text-muted-foreground">{words}</span>
      </p>
      <div className="stg:flex stg:shrink-0 stg:flex-wrap stg:gap-2">
        {children}
      </div>
    </div>
  );
}

/** The organization's name, for "joins Acme's skills"; its own words while it reads. */
function useOrgName(org: string): string {
  const { organization } = useOrganization(org !== "" ? org : null);
  const name = organization?.metadata?.name ?? "";
  return name !== "" ? `${name}'s` : "your organization's";
}

// ---------------------------------------------------------------------------
// Skills
// ---------------------------------------------------------------------------

/** Props for {@link SkillsEditor}. */
export interface SkillsEditorProps extends PartEditorProps {
  /** Some plugin on the agent brings skills: they are not in this list. */
  readonly pluginsBringSkills: boolean;
}

/** The Skills editor: the organization's skills, and Upload. */
export function SkillsEditor(props: SkillsEditorProps) {
  const search = useSkillSearch(props.org);
  const elsewhere = useElsewhere(props, search, ApiResourceKind.skill);
  const writes = listWrites(props);
  const canUpload = useCanCreateSkill(
    props.org !== "" ? props.org : null,
  ).allowed;
  const [uploading, setUploading] = useState(false);
  const [comparing, setComparing] = useState(false);
  const orgName = useOrgName(props.org);
  const down = search.error !== null;

  const uploaded = (skill: Skill) => {
    setUploading(false);
    void writes.add({
      org: skill.metadata?.org ?? props.org,
      slug: skill.metadata?.slug ?? "",
      id: skill.metadata?.id ?? "",
    });
  };

  return (
    <>
      <PartPicker
        what="skills"
        search={search}
        elsewhere={elsewhere}
        isOn={writes.isOn}
        onAdd={(result) => writes.add(result)}
        onRemove={writes.remove}
        busy={props.busy}
        trouble={props.trouble}
        onDone={props.onDone}
      >
        {canUpload && (
          <NotInList
            words={
              down
                ? "Upload a skill: a .zip with a SKILL.md inside. Upload still works while the list is down."
                : `Upload a skill: a .zip with a SKILL.md inside. It joins ${orgName} skills and is added to this agent; other agents get it only when they name it.`
            }
          >
            <Button
              variant="outline"
              size="xs"
              icon={<Plus className="stg:size-3.5" />}
              onClick={() => setUploading(true)}
            >
              Upload a skill
            </Button>
          </NotInList>
        )}
        {props.pluginsBringSkills && !down && (
          <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
            Skills that come with a plugin are not listed here: they stay while
            the plugin does.
          </p>
        )}
      </PartPicker>
      <DialogShell open={uploading} onOpenChange={setUploading} width={comparing ? "4xl" : "2xl"}>
        <DialogHeader
          title="Upload a skill"
          description={`The skill joins ${orgName} skills, then is added to ${props.agentName}.`}
        />
        <DialogBody className="stg:pb-5">
          {uploading && (
            <SkillUploader
              org={props.org}
              addTo={props.agentName}
              variant="plain"
              onComparingChange={setComparing}
              onComplete={uploaded}
              onCancel={() => setUploading(false)}
            />
          )}
        </DialogBody>
      </DialogShell>
    </>
  );
}

// ---------------------------------------------------------------------------
// Plugins
// ---------------------------------------------------------------------------

/** Props for {@link PluginsEditor}. */
export interface PluginsEditorProps extends PartEditorProps {
  /** Where the host's Marketplace is; no Marketplace without it. */
  readonly marketplaceHref?: string;
  readonly renderLink?: RenderLink;
}

/** The Plugins editor: the organization's plugins, Upload and the Marketplace, for its admins. */
export function PluginsEditor(props: PluginsEditorProps) {
  const search = usePluginSearch(props.org);
  const elsewhere = useElsewhere(props, search, ApiResourceKind.plugin);
  const writes = listWrites(props);
  const admin = useCanCreatePlugin(props.org !== "" ? props.org : null).allowed;
  const [uploading, setUploading] = useState(false);
  const orgName = useOrgName(props.org);
  const down = search.error !== null;
  const market = props.marketplaceHref !== undefined;

  const installed = ({ plugin }: InstallPluginOutcome) => {
    setUploading(false);
    void writes.add({
      org: plugin.metadata?.org ?? props.org,
      slug: plugin.metadata?.slug ?? "",
      id: plugin.metadata?.id ?? "",
    });
  };

  return (
    <>
      <PartPicker
        what="plugins"
        search={search}
        elsewhere={elsewhere}
        isOn={writes.isOn}
        onAdd={(result) => writes.add(result)}
        onRemove={writes.remove}
        busy={props.busy}
        trouble={props.trouble}
        onDone={props.onDone}
      >
        {admin && (
          <NotInList
            words={
              down
                ? market
                  ? "Upload a plugin or find one in the Marketplace. Both still work while the list is down."
                  : "Upload a plugin. Upload still works while the list is down."
                : market
                  ? "Upload a plugin folder or .zip (Claude Code, Cursor or Codex), or find one in the Marketplace. It joins your organization's plugins. Only admins see these."
                  : "Upload a plugin folder or .zip (Claude Code, Cursor or Codex). It joins your organization's plugins. Only admins see this."
            }
          >
            <Button
              variant="outline"
              size="xs"
              icon={<Plus className="stg:size-3.5" />}
              onClick={() => setUploading(true)}
            >
              Upload a plugin
            </Button>
            {props.marketplaceHref !== undefined && (
              <LinkButton
                href={props.marketplaceHref}
                variant="outline"
                size="xs"
                renderLink={props.renderLink}
              >
                Marketplace
              </LinkButton>
            )}
          </NotInList>
        )}
      </PartPicker>
      <DialogShell open={uploading} onOpenChange={setUploading} width="2xl">
        <DialogHeader
          title="Upload a plugin"
          description={`The plugin joins ${orgName} plugins, then is added to ${props.agentName}.`}
        />
        <DialogBody className="stg:pb-5">
          {uploading && (
            <PluginUploader
              org={props.org}
              onComplete={installed}
              onCancel={() => setUploading(false)}
            />
          )}
        </DialogBody>
      </DialogShell>
    </>
  );
}

// ---------------------------------------------------------------------------
// Subagents
// ---------------------------------------------------------------------------

/** Props for {@link SubagentsEditor}. */
export interface SubagentsEditorProps extends PartEditorProps {
  /** The agent itself, never offered as its own subagent. */
  readonly self: { readonly org: string; readonly slug: string };
}

/** The Subagents editor: the organization's agents, but this one. */
export function SubagentsEditor(props: SubagentsEditorProps) {
  const search = useAgentSearch(props.org);
  const elsewhere = useElsewhere(props, search, ApiResourceKind.agent);
  // An added agent goes with no pin: the server pins it to that agent's latest.
  const writes = listWrites(props, ({ version: _pin, ...ref }) => ref);
  const full =
    props.refs.length >= MAX_SUBAGENTS
      ? `An agent lists at most ${MAX_SUBAGENTS} subagents.`
      : undefined;
  return (
    <PartPicker
      what="agents"
      search={search}
      elsewhere={elsewhere}
      isOn={writes.isOn}
      hide={(result) =>
        result.org === props.self.org && result.slug === props.self.slug
      }
      onAdd={(result) => writes.add(result)}
      onRemove={writes.remove}
      full={full}
      busy={props.busy}
      trouble={props.trouble}
      onDone={props.onDone}
    >
      <p className="stg:m-0 stg:text-xs stg:text-muted-foreground">
        It hands a task to one of these and reads the answer back. Up to{" "}
        {MAX_SUBAGENTS}.
      </p>
    </PartPicker>
  );
}
