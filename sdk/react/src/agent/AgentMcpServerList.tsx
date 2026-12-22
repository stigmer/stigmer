"use client";

// The list of MCP servers an agent writes itself, and, while editing, the
// form that adds or changes one: the agent page's "MCP servers" section,
// where each change is a save. A change hands the host the whole list,
// untouched servers as they were, so the server's admin check sees them as
// echoes. A row shows the server's
// name, its URL, the headers it is sent with (a value that only names keys
// shown, any other read as "set": `agentMcpServers.ts`) and whatever the
// host puts beside it and under its address. The form checks what the console can see before it
// hands the list on (`agentMcpServerProblem`); the host shows a refusal.
// Pinned by `__tests__/AgentDetailView.mcpServers.test.tsx`.

import { Fragment, type ReactNode, useCallback, useId, useState } from "react";
import { Button } from "../button/Button.js";
import { McpServerIcon } from "../plugin/McpServerIcon.js";
import { type HeaderRow, HeaderRowsEditor, headerRowsOf } from "../plugin/HeaderRowsEditor.js";
import { type AgentMcpServerValue, agentMcpServerProblem, headerValueShown } from "./agentMcpServers.js";
import { IconButton } from "../button/IconButton.js";
import { PlusGlyph } from "../internal/thread-card/glyphs.js";
import { FIELD_LABEL_CLASSES, FieldError, TextInput } from "../internal/form/index.js";

/** Props for {@link AgentMcpServerList}. */
export interface AgentMcpServerListProps {
  readonly servers: readonly AgentMcpServerValue[];
  /** When `true`, each row can be changed or removed, and a server added. */
  readonly editing: boolean;
  readonly isSaving?: boolean;
  /** Hands the host the whole list after a change. Resolves to whether it was kept; a form closes only then. */
  readonly onChange: (servers: AgentMcpServerValue[]) => Promise<boolean> | boolean;
  /**
   * The host's parts of a row: it is handed the server and `row`, and
   * returns `row` called with what goes beside the name (`status`: the
   * agent page's login at its address), under the address (`line`: why that
   * login reads as it does) and below the headers (`below`: Check tools).
   * One call per server, so the host can render a component of its own that
   * holds the state its parts share.
   */
  readonly renderRow?: (server: AgentMcpServerValue, row: (slots: ServerRowSlots) => ReactNode) => ReactNode;
  /** The words shown when there is no server. */
  readonly emptyText: string;
}

/** What a host puts in one server's row (see {@link AgentMcpServerListProps.renderRow}). */
export interface ServerRowSlots {
  readonly status?: ReactNode;
  readonly line?: ReactNode;
  readonly below?: ReactNode;
}

/** Lists an agent's own MCP servers and, while editing, adds, changes and removes them. */
export function AgentMcpServerList({ servers, editing, isSaving, onChange, renderRow, emptyText }: AgentMcpServerListProps) {
  // The form open: a new server, or the row at an index being changed.
  const [open, setOpen] = useState<"new" | number | null>(null);
  const isOpen = editing ? open : null;

  const save = useCallback(
    async (next: AgentMcpServerValue[]) => {
      if (await onChange(next)) setOpen(null);
    },
    [onChange],
  );

  return (
    <div className="stg:flex stg:flex-col">
      {servers.length > 0 ? (
        <ul className="stg:m-0 stg:flex stg:list-none stg:flex-col stg:divide-y stg:divide-border stg:p-0" aria-label="MCP servers">
          {servers.map((server, index) =>
            isOpen === index ? (
              <li key={server.name} className="stg:px-3 stg:py-3">
                <AgentMcpServerForm
                  initial={server}
                  others={servers.filter((_, i) => i !== index).map((s) => s.name)}
                  isSaving={isSaving}
                  submitLabel="Save"
                  onSubmit={(changed) => save(servers.map((s, i) => (i === index ? changed : s)))}
                  onCancel={() => setOpen(null)}
                />
              </li>
            ) : (
              <Fragment key={server.name}>
                {(renderRow ?? noSlots)(server, (slots) => (
                  <ServerRow
                    server={server}
                    {...slots}
                    canEdit={editing && isOpen === null}
                    isSaving={isSaving}
                    onEdit={() => setOpen(index)}
                    onRemove={() => void save(servers.filter((_, i) => i !== index))}
                  />
                ))}
              </Fragment>
            ),
          )}
        </ul>
      ) : (
        <p className="stg:px-3 stg:py-3 stg:text-xs stg:text-muted-foreground stg:italic">{emptyText}</p>
      )}

      {editing && (
        <div className="stg:border-t stg:border-border stg:px-3 stg:py-2">
          {isOpen === "new" ? (
            <AgentMcpServerForm
              others={servers.map((s) => s.name)}
              isSaving={isSaving}
              submitLabel="Add"
              onSubmit={(added) => save([...servers, added])}
              onCancel={() => setOpen(null)}
            />
          ) : (
            isOpen === null && (
              <Button
                variant="outline"
                size="xs"
                onClick={() => setOpen("new")}
                icon={<PlusGlyph size={12} />}
                className="stg:border-dashed"
              >
                Add MCP server
              </Button>
            )
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// One server
// ---------------------------------------------------------------------------

/** A row with nothing of the host's. */
function noSlots(_server: AgentMcpServerValue, row: (slots: ServerRowSlots) => ReactNode): ReactNode {
  return row({});
}

function ServerRow({
  server,
  status,
  line,
  below,
  canEdit,
  isSaving,
  onEdit,
  onRemove,
}: {
  readonly server: AgentMcpServerValue;
  readonly status?: ReactNode;
  readonly line?: ReactNode;
  readonly below?: ReactNode;
  readonly canEdit: boolean;
  readonly isSaving?: boolean;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
}) {
  const headers = Object.entries(server.headers);
  return (
    <li className="stg:flex stg:flex-col stg:gap-1 stg:px-3 stg:py-2">
      <div className="stg:flex stg:flex-wrap stg:items-center stg:gap-x-3 stg:gap-y-1">
        <span className="stg:flex stg:min-w-0 stg:items-center stg:gap-3">
          <McpServerIcon className="stg:size-4 stg:shrink-0 stg:text-muted-foreground" />
          <span className="stg:truncate stg:text-sm stg:font-medium stg:text-foreground">{server.name}</span>
        </span>
        <span className="stg:ml-auto stg:flex stg:min-w-0 stg:items-center stg:gap-2">
          {status}
          {canEdit && (
            <>
              <Button type="button" variant="ghost" size="xs" onClick={onEdit} disabled={isSaving} aria-label={`Change ${server.name}`}>
                Change
              </Button>
              <IconButton
                label={`Remove ${server.name}`}
                size="xs"
                onClick={onRemove}
                disabled={isSaving}
                icon={<XIcon className="stg:size-3.5" />}
                className="stg:hover:bg-destructive-subtle stg:hover:text-destructive"
              />
            </>
          )}
        </span>
      </div>
      <p className="stg:break-all stg:pl-7 stg:font-mono stg:text-xs stg:text-muted-foreground">{server.url}</p>
      {line !== undefined && line !== null && <p className="stg:m-0 stg:pl-7 stg:text-xs stg:text-muted-foreground">{line}</p>}
      {headers.length > 0 && (
        <dl className="stg:m-0 stg:flex stg:flex-col stg:gap-0.5 stg:pl-7 stg:text-xs" aria-label={`Headers ${server.name} is sent with`}>
          {headers.map(([header, value]) => (
            <div key={header} className="stg:flex stg:min-w-0 stg:gap-2">
              <dt className="stg:shrink-0 stg:font-mono stg:text-foreground">{header}</dt>
              <dd className="stg:m-0 stg:min-w-0 stg:break-all stg:font-mono stg:text-muted-foreground">{headerValueShown(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {below}
    </li>
  );
}

// ---------------------------------------------------------------------------
// The form for one server
// ---------------------------------------------------------------------------

function AgentMcpServerForm({
  initial,
  others,
  isSaving,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  readonly initial?: AgentMcpServerValue;
  /** The names of the agent's other servers, each taken. */
  readonly others: readonly string[];
  readonly isSaving?: boolean;
  readonly submitLabel: string;
  readonly onSubmit: (server: AgentMcpServerValue) => Promise<void>;
  readonly onCancel: () => void;
}) {
  const baseId = useId();
  const [name, setName] = useState(initial?.name ?? "");
  const [url, setUrl] = useState(initial?.url ?? "");
  const [headers, setHeaders] = useState<readonly HeaderRow[]>(() => headerRowsOf(initial?.headers ?? {}));
  const [problem, setProblem] = useState<string | null>(null);

  const submit = () => {
    const entries = headers.map((row): [string, string] => [row.key.trim(), row.value]);
    const draft = { name: name.trim(), url: url.trim(), headers: entries };
    const found = agentMcpServerProblem(draft, others);
    setProblem(found);
    if (found !== null) return;
    void onSubmit({ ...draft, headers: Object.fromEntries(entries) });
  };

  return (
    <div role="group" aria-label={initial ? `Change ${initial.name}` : "New MCP server"} className="stg:flex stg:flex-col stg:gap-3">
      <div className="stg:flex stg:flex-col stg:gap-1">
        <label htmlFor={`${baseId}-name`} className={FIELD_LABEL_CLASSES}>
          Name
        </label>
        <TextInput
          id={`${baseId}-name`}
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="ledger"
          autoComplete="off"
          spellCheck={false}
          disabled={isSaving}
        />
        <p className="stg:text-xs stg:text-muted-foreground">
          Lowercase letters, digits and hyphens. Its tools are named <code className="stg:font-mono">{"mcp__<name>__<tool>"}</code>.
        </p>
      </div>

      <div className="stg:flex stg:flex-col stg:gap-1">
        <label htmlFor={`${baseId}-url`} className={FIELD_LABEL_CLASSES}>
          URL
        </label>
        <TextInput
          id={`${baseId}-url`}
          type="url"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder="https://ledger.acme-books.example/mcp"
          autoComplete="off"
          spellCheck={false}
          disabled={isSaving}
        />
      </div>

      <HeaderRowsEditor rows={headers} onChange={setHeaders} disabled={isSaving} />

      {problem !== null && (
        <FieldError>
          {problem}
        </FieldError>
      )}

      <div className="stg:flex stg:justify-end stg:gap-2">
        <Button type="button" variant="outline" size="xs" onClick={onCancel} disabled={isSaving}>
          Cancel
        </Button>
        <Button type="button" variant="primary" size="xs" onClick={submit} disabled={isSaving}>
          {isSaving ? "Saving…" : submitLabel}
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Icons: inline SVGs, as the agent page draws them
// ---------------------------------------------------------------------------

function XIcon({ className }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m4 4 8 8M12 4l-8 8" />
    </svg>
  );
}
