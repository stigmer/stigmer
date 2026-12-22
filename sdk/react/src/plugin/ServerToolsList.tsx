"use client";

/**
 * What a "Check tools" answered, below a server's row: the check's failure
 * as a failed notice (what happened, the server's own words, that nothing
 * else changed, and Try again), or each tool the server lists by name with
 * what it does and whether the server marks it destructive. Nothing before
 * the first check. Shared by a plugin's server row (`PluginServerRow`) and
 * an agent's own server (`AgentMcpServersSection`); the kit's own, not
 * exported from its barrel.
 */

import { cn } from "@stigmer/design-tokens";
import { UNSTYLED_LIST } from "../internal/element-resets.js";
import { Tag } from "../internal/surface/Tag.js";
import { Notice } from "../internal/surface/Notice.js";
import { serverSentence } from "../internal/server-words.js";
import type { UseServerToolsReturn } from "./useToolsCheck.js";

export function ServerToolsList({ serverName, tools }: { readonly serverName: string; readonly tools: UseServerToolsReturn }) {
  return (
    <>
      {tools.error && (
        <Notice
          tone="failed"
          headline="Couldn't list its tools."
          act={{ label: "Try again", onClick: () => void tools.check(), busy: tools.isChecking }}
          actSize="xs"
        >
          <p className="stg:m-0">{serverSentence(tools.error)} Its sign-in and the agent are unchanged.</p>
        </Notice>
      )}
      {tools.tools !== null &&
        (tools.tools.length === 0 ? (
          <p className="stg:text-xs stg:text-muted-foreground">The server lists no tools.</p>
        ) : (
          <ul
            className={cn(UNSTYLED_LIST, "stg:flex stg:flex-col stg:divide-y stg:divide-border stg:rounded-md stg:border stg:border-border")}
            aria-label={`Tools of ${serverName}`}
          >
            {tools.tools.map((tool) => (
              <li key={tool.name} className="stg:flex stg:flex-col stg:gap-0.5 stg:px-3 stg:py-2">
                <span className="stg:flex stg:items-center stg:gap-2">
                  <span className="stg:font-mono stg:text-xs stg:text-foreground">{tool.name}</span>
                  {tool.destructive && <Tag>Destructive</Tag>}
                </span>
                {tool.description && <span className="stg:text-xs stg:text-muted-foreground">{tool.description}</span>}
              </li>
            ))}
          </ul>
        ))}
    </>
  );
}
