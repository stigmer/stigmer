// `stigmer invite` — make an invitation and print its link.
//
//   stigmer invite [--role viewer|member|admin|owner] [--expires-in 30d]
//                  [--max-uses <n>] [--label <text>]
//
// An invitation is a verb here and not a manifest kind: the server makes the
// link's token when the invitation is created, and whoever holds the link
// joins, so a file that made one would put the maker of a live secret in a
// repository, and applying it twice would have no meaning. Its defaults are
// the console's own form's, so the same act is the same on both faces. Links
// are listed and revoked in the console.
//
// The link is the command's answer, so it goes to stdout bare and can be
// piped; what a person reads beside it goes to stderr.
//
// Everything that can be refused here is refused before the invitation is
// made: the flags, a server that serves no invitations (the question
// `stigmer usage hours` asks of its kind), and a console whose address the
// CLI cannot tell. Thin handler: resources/invitation.ts holds the work.
// Heavy modules are lazy-imported so `--help` stays fast.

import type { Command } from "commander";
import {
  contextOrganizationLabel,
  ensureAuthenticated,
  resolveContextOrganization,
  resolveOrganization,
} from "../config/index.js";
import { UsageError } from "../errors/index.js";
import type { OutputFlags } from "../output/index.js";
import { addValueFlags, globalOrg, resultFormat } from "./shared.js";

interface InviteFlags extends OutputFlags {
  role: string;
  expiresIn: string;
  maxUses?: string;
  label?: string;
}

/** What `invite` says on a server that serves no invitations. */
export const INVITATIONS_NOT_SERVED =
  "This server has no invitations: they are part of Stigmer Cloud and Stigmer Enterprise. On the open source server, everyone its sign-in lets in joins its one organization.";

/** The lines `requireOrganization` prints for setting the organization. */
const SET_ORG_WITH = ["stigmer invite --org <org>", "stigmer config context set --org <org>"];

export function registerInvite(program: Command): void {
  const invite = program
    .command("invite")
    .description("make an invitation to the organization and print its link (organization admins; Stigmer Cloud and Enterprise)")
    .option("--role <role>", "the role it gives: viewer, member, admin or owner", "viewer")
    .option("--expires-in <duration>", "how long the link works, at most 30d (e.g. 12h, 7d)", "30d")
    .option("--max-uses <n>", "how many people can join with it (default: any number)")
    .option("--label <text>", "a name to tell it from your other links in the console")
    .action((options: InviteFlags, command: Command) => runInvite(options, command));
  addValueFlags(invite);
}

async function runInvite(options: InviteFlags, command: Command): Promise<void> {
  const format = resultFormat(options);
  const invitations = await import("../resources/invitation.js");
  const request = invitations.parseInvitationFlags(options, new Date());

  const [{ connectBackend }, { requireOrganization }, { ApiResourceKind }, { renderValue }] = await Promise.all([
    import("../backend.js"),
    import("../client/single-org.js"),
    import("@stigmer/apis/ai/stigmer/commons/apiresource/apiresourcekind/api_resource_kind_pb"),
    import("../output/command-result.js"),
  ]);
  const client = connectBackend();
  ensureAuthenticated(client.config);
  if (!(await client.isResourceAvailable(ApiResourceKind.invitation))) {
    throw new UsageError(INVITATIONS_NOT_SERVED);
  }
  const site = invitations.inviteConsole(client.config, process.env);
  const org = resolveOrganization(client.config, globalOrg(command));
  await requireOrganization(client.stigmer, org, SET_ORG_WITH);

  const made = await invitations.createInvitation(client.stigmer, org, request, site);
  renderValue(made.url, invitations.invitationJson(made), format);
  if (format !== "json") {
    const orgLabel = org !== "" && org === resolveContextOrganization(client.config) ? contextOrganizationLabel(client.config) : org;
    process.stderr.write(invitations.invitationNote(made, orgLabel, site));
  }
  if (site.assumed) process.stderr.write(invitations.ASSUMED_CONSOLE_NOTE);
}
