// `stigmer invite`'s work: read the flags, find the console the link points
// at, make the invitation, and say who can use it.
//
// The link is the console's address and `/invite/<token>`, as the console
// builds it (sdk/react's InvitationManager). The CLI knows that address for
// certain on Stigmer Cloud and under STIGMER_CONSOLE_URL. For a server
// registered at its own address it assumes the server serves its console
// there, as chat links do, and says so. Anywhere else (a cloud entry given
// another endpoint, a server named by STIGMER_SERVER_ADDRESS) the rule would
// name some other server's console, so nothing is made: a live link at the
// wrong site is worse than none.

import { timestampDate } from "@bufbuild/protobuf/wkt";
import { type Invitation, InvitationSchema } from "@stigmer/apis/ai/stigmer/iam/invitation/v1/api_pb";
import { IamRole } from "@stigmer/apis/ai/stigmer/iam/v1/enum_pb";
import { iamRoleDisplayName, type Stigmer } from "@stigmer/client";
import { ExitCode } from "@stigmer/client/exit-codes";
import { parseExpiration } from "../commands/apikey/duration.js";
import { type Config, knownConsoleURL, resolveConsoleURL, resolveServerAddress } from "../config/index.js";
import { CliExitError } from "../errors/cli-exit-error.js";
import { UsageError } from "../errors/usage-error.js";
import { protoToJsonValue } from "../output/index.js";

/** The roles `--role` accepts, by the word a person types. */
const ROLES: ReadonlyMap<string, IamRole> = new Map([
  ["viewer", IamRole.viewer],
  ["member", IamRole.member],
  ["admin", IamRole.admin],
  ["owner", IamRole.owner],
]);

/** The longest an invitation lasts, the server's own limit. */
const MAX_EXPIRY_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * How far short of the limit the longest invitation is sent. The server
 * measures the limit on its own clock, so a computer a few seconds ahead
 * would have a plain 30 days refused.
 */
const CLOCK_DRIFT_MS = 5 * 60 * 1000;

/** The contract's limits: an int32 count (0 is any number) and a 200-character label. */
const MAX_USES_LIMIT = 2 ** 31 - 1;
const MAX_LABEL_LENGTH = 200;

/** Said when the link points at a server's own address, which may not be where its console is. */
export const ASSUMED_CONSOLE_NOTE =
  "The link assumes this server's console is at the server's own address. If it is somewhere else, put that address in place of the part before /invite/, and set STIGMER_CONSOLE_URL to it for next time.\n";

/** What the flags ask for. */
export interface InvitationRequest {
  readonly role: IamRole;
  readonly expiresAt: Date;
  /** How many people can join; 0 is any number. */
  readonly maxUses: number;
  readonly label: string;
  readonly name: string;
}

/** The console a link points at; `assumed` when it is the server's own address, taken for the console's. */
export interface InviteConsole {
  readonly url: string;
  readonly assumed: boolean;
}

/** An invitation that was made, with its link. */
export interface MadeInvitation {
  readonly invitation: Invitation;
  readonly url: string;
}

/** Read the flags as typed, refusing what the server would before anything is sent. */
export function parseInvitationFlags(
  flags: { readonly role: string; readonly expiresIn: string; readonly maxUses?: string; readonly label?: string },
  now: Date,
): InvitationRequest {
  const role = ROLES.get(flags.role.trim().toLowerCase());
  if (role === undefined) {
    throw new UsageError(`unknown role "${flags.role}"\n\nUse --role viewer, member, admin or owner.`);
  }
  const lasts = parseExpiration(flags.expiresIn);
  if (lasts > MAX_EXPIRY_MS) {
    throw new UsageError("Invitation expiration cannot exceed 30 days from now\n\nUse --expires-in 30d or less.");
  }
  const label = (flags.label ?? "").trim();
  if ([...label].length > MAX_LABEL_LENGTH) {
    throw new UsageError(`--label can have at most ${MAX_LABEL_LENGTH} characters`);
  }
  return {
    role,
    expiresAt: new Date(now.getTime() + Math.min(lasts, MAX_EXPIRY_MS - CLOCK_DRIFT_MS)),
    maxUses: parseMaxUses(flags.maxUses),
    label,
    name: label === "" ? `invite-${now.getTime()}` : label,
  };
}

function parseMaxUses(value: string | undefined): number {
  if (value === undefined) return 0;
  const uses = /^\d+$/.test(value) ? Number(value) : 0;
  if (uses < 1 || uses > MAX_USES_LIMIT) {
    throw new UsageError(
      `--max-uses must be a whole number from 1, not "${value}"\n\nUse 1 for one person, or leave it out for any number.`,
    );
  }
  return uses;
}

/** The console an invitation's link points at, or a refusal where the CLI cannot tell. */
export function inviteConsole(config: Config, env: NodeJS.ProcessEnv): InviteConsole {
  const known = knownConsoleURL(config, env);
  if (known !== undefined) return { url: known, assumed: false };
  if (resolveServerAddress(config, env).source === "selfhost") {
    return { url: resolveConsoleURL(config, env), assumed: true };
  }
  throw new UsageError(
    "no invitation was made: the CLI does not know this server's console address, where the link must point\n\n" +
      "Set STIGMER_CONSOLE_URL to it (for example https://console.example.com) and run this again.",
  );
}

/** Make the invitation and build its link. */
export async function createInvitation(
  client: Pick<Stigmer, "invitation">,
  org: string,
  request: InvitationRequest,
  site: InviteConsole,
): Promise<MadeInvitation> {
  const invitation = await client.invitation.create({
    org,
    name: request.name,
    role: request.role,
    expiresAt: request.expiresAt,
    maxRedemptions: request.maxUses,
    ...(request.label === "" ? {} : { label: request.label }),
  });
  const token = invitation.status?.token ?? "";
  if (token === "") {
    throw new CliExitError("the server made the invitation but returned no link", ExitCode.General, [
      `Copy it in the console: ${pageOf(site, "/settings/invitations")}`,
    ]);
  }
  return { invitation, url: pageOf(site, `/invite/${token}`) };
}

/** The invitation as the API returns it, plus its link. */
export function invitationJson(made: MadeInvitation): Record<string, unknown> {
  return { ...(protoToJsonValue(InvitationSchema, made.invitation) as Record<string, unknown>), url: made.url };
}

/** What a person reads beside the link: who can use it, as what, until when, and where to revoke it. */
export function invitationNote(made: MadeInvitation, orgLabel: string, site: InviteConsole): string {
  const spec = made.invitation.spec;
  const org = orgLabel === "" ? "the organization" : orgLabel;
  const roleName = iamRoleDisplayName(spec?.role ?? IamRole.viewer);
  const role = `${/^[AEIOU]/.test(roleName) ? "an" : "a"} ${roleName}`;
  const until = spec?.expiresAt === undefined ? "" : ` until ${timestampDate(spec.expiresAt).toISOString().slice(0, 10)}`;
  const uses = spec?.maxRedemptions ?? 0;
  const who =
    uses === 0
      ? `Anyone with this link can join ${org} as ${role}${until}.`
      : `${uses === 1 ? "One person" : `Up to ${uses} people`} can join ${org} with this link, as ${role},${until}.`;
  return `${who}\nRevoke it in the console under Settings, Invitations: ${pageOf(site, "/settings/invitations")}\n`;
}

/** A page of the console, joined with one slash however its address was written. */
function pageOf(site: InviteConsole, path: string): string {
  let end = site.url.length;
  while (end > 0 && site.url[end - 1] === "/") end--;
  return `${site.url.slice(0, end)}${path}`;
}
