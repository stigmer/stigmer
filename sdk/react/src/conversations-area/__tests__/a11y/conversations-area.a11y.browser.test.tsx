// Accessibility audit — the Conversations area's own parts.
//
// Covers the column head over each list (the switch with From channels'
// count and its meaning-stating name, the who-can-see line) and while the
// list is still being chosen, and your sessions in both densities: listed
// with the open one lit and the closing line, empty, and failed with Try
// again — each in light + dark against the shipped stylesheet.

import { describe, it, afterEach } from "vitest";
import { ConversationsColumnHead } from "../../ConversationsColumnHead.js";
import { SessionList, type SessionListActivity } from "../../SessionList.js";
import type { RenderSidebarLink } from "../../../sidebar/types.js";
import { COLOR_MODES, auditA11y, renderAudited, resetAudit } from "../../../__tests__/helpers/a11y-audit.js";

const NOW = new Date("2026-07-20T11:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const noop = () => {};

const anchor: RenderSidebarLink = ({ href, className, children, "aria-current": current }) => (
  <a href={href} className={className} aria-current={current}>
    {children}
  </a>
);

const LISTED: SessionListActivity = {
  entries: [
    { id: "ses_1", subject: "Is the July rent accrual on the right account?", updatedAt: hoursAgo(2) },
    { id: "ses_2", subject: "Vendor credits for July", updatedAt: hoursAgo(26) },
    { id: "ses_3", subject: "Draft the reply to the auditor about prepaid insurance", updatedAt: hoursAgo(96) },
  ],
  limit: 30,
};

afterEach(() => {
  resetAudit();
});

describe("Conversations area a11y", () => {
  it.each(COLOR_MODES)("column head over each list, and while choosing (%s)", async (mode) => {
    const container = renderAudited(
      <div>
        <ConversationsColumnHead list="yours" onListChange={noop} renderLink={anchor} channelsBadgeCount={3} />
        <ConversationsColumnHead list="channels" onListChange={noop} renderLink={anchor} channelsBadgeCount={140} headingLevel={2} />
        <ConversationsColumnHead list={null} onListChange={noop} renderLink={anchor} headingLevel={2} />
      </div>,
      mode,
      { width: 320 },
    );
    await auditA11y(container, `conversations column head · ${mode}`);
  });

  it.each(COLOR_MODES)("your sessions listed, the open one lit, in both densities (%s)", async (mode) => {
    const container = renderAudited(
      <div>
        <SessionList activity={LISTED} renderLink={anchor} activeSessionId="ses_1" now={NOW} />
        <div className="stg:bg-sidebar">
          <SessionList activity={LISTED} renderLink={anchor} activeSessionId="ses_2" density="compact" now={NOW} />
        </div>
      </div>,
      mode,
      { width: 320 },
    );
    await auditA11y(container, `session list · ${mode}`);
  });

  it.each(COLOR_MODES)("your sessions empty and failed, in both densities (%s)", async (mode) => {
    const failed: SessionListActivity = { entries: [], error: new Error("the activity service did not answer"), refetch: noop };
    const container = renderAudited(
      <div>
        <SessionList activity={{ entries: [] }} renderLink={anchor} now={NOW} />
        <SessionList activity={failed} renderLink={anchor} now={NOW} />
        <div className="stg:bg-sidebar">
          <SessionList activity={{ entries: [] }} renderLink={anchor} density="compact" now={NOW} />
          <SessionList activity={failed} renderLink={anchor} density="compact" now={NOW} />
        </div>
      </div>,
      mode,
      { width: 320, height: 1200 },
    );
    await auditA11y(container, `session list empty and failed · ${mode}`);
  });
});
