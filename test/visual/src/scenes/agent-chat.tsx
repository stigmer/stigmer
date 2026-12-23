// <AgentChat>'s frames, as a product embeds them for its signed-in people:
// a whole page of its own, a panel docked beside the product's page, and
// the corner popup, closed while a long turn works (its button says what
// the agent is doing) and open on a finished turn. The product's page is a plain surface: the
// frames are what is pictured. The conversation is answered as the session
// view's scenes answer it. `dockedBeside` is the panel's docking alone, so
// a scene that draws a product's own page (the story's) docks the panel
// exactly as these do. A chat that cannot start (its agent not found, an
// app user signed in with no role) says why under its box, in the end
// user's words. The handover's chat is the page as `stigmer app-handover`
// writes it, with every developer control switched off; the customer's chat
// is that chat on a conversation, in a panel beside the app's page, with no
// summary and no download (stigmer/stigmer#3628), finished or at work, or
// as a page of its own, with New conversation above it; and a
// customer's first message refused for the organization's missing model key
// reads that the assistant can't answer yet (stigmer/stigmer#3633).
import type { ReactElement } from "react";
import { clone, create } from "@bufbuild/protobuf";
import { Code, ConnectError, type ConnectRouter } from "@connectrpc/connect";
import { AgentQueryController } from "@stigmer/apis/ai/stigmer/agentic/agent/v1/query_pb";
import { RunConfigSchema } from "@stigmer/apis/ai/stigmer/agentic/run/v1/invocation_pb";
import { Harness } from "@stigmer/apis/ai/stigmer/agentic/session/v1/enum_pb";
import { IdentityAccountSchema } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/api_pb";
import { IdentityAccountProvisioningMode } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/enum_pb";
import { IdentityAccountQueryController } from "@stigmer/apis/ai/stigmer/iam/identityaccount/v1/query_pb";
import { OrganizationQueryController } from "@stigmer/apis/ai/stigmer/tenancy/organization/v1/query_pb";
import { ErrorInfoSchema } from "@stigmer/apis/google/rpc/error_details_pb";
import { StigmerError } from "@stigmer/client";
import { AgentChat, ProviderKeyNotice } from "@stigmer/react-sdk";
import { samples, scenarios, type ScenarioName } from "@stigmer/react-sdk/test";
import { LiveConversation } from "../live-server.ts";
import type { Drawing } from "./drawing.ts";
import { sessionRoutes } from "./session.tsx";
import { ACCOUNT, ORGANIZATION } from "../fixtures.ts";
import { ANTHROPIC_ONLY, launcherRoutes } from "./models.tsx";

const AGENT = samples.agent().metadata!;

/** The product's `page` with the chat docked beside it as a 390-wide panel, the pair one screen tall. */
export function dockedBeside(page: ReactElement, chat: ReactElement): ReactElement {
  return (
    <div style={{ height: "calc(100vh - 48px)", display: "flex" }}>
      {page}
      <div style={{ width: 390, flex: "none" }} className="stg:border-l stg:border-border">
        {chat}
      </div>
    </div>
  );
}

/** The product's page, with the chat beside it or over it. */
function productPage(chat: ReactElement, docked: boolean): ReactElement {
  const surface = <div className="stg:flex-1 stg:bg-muted" />;
  if (docked) return dockedBeside(surface, chat);
  return (
    <div style={{ height: "calc(100vh - 48px)", display: "flex" }}>
      {surface}
      {chat}
    </div>
  );
}

/** The `name` conversation in `variant`, open or closed. */
export function agentChatScene(name: ScenarioName, variant: "page" | "panel" | "popup", open: boolean): Drawing {
  const scenario = scenarios[name];
  const session = scenario.session ?? samples.session();
  return {
    inOrganization: true,
    routes: sessionRoutes(scenario),
    liveRoutes: () => new LiveConversation(scenario).routes(),
    render: () => {
      const chat = (
        <AgentChat
          agent={`${AGENT.org}/${AGENT.slug}`}
          org={session.metadata!.org}
          variant={variant}
          defaultOpen={open}
          defaultSessionId={session.metadata!.id}
        />
      );
      // The page frame is the product's page: the chat fills it.
      if (variant === "page") return <div style={{ height: "calc(100vh - 48px)" }}>{chat}</div>;
      return productPage(chat, variant === "panel");
    },
  };
}

/** Why a scene's chat cannot start: its agent is gone, or its app user was signed in with no role. */
export type ChatSetupFailure = "agent-not-found" | "no-access";

/**
 * `<AgentChat>` as a page, pinned to an agent the server will not give: the
 * agent read answers not found, for a member of the organization whose
 * agent is gone, or for an app user the host signed in with no role (no
 * organization of their own), so the chat says which under its box.
 */
export function agentChatSetupFailedScene(failure: ChatSetupFailure): Drawing {
  const appUser = failure === "no-access";
  const account = clone(IdentityAccountSchema, ACCOUNT);
  if (appUser) account.spec!.provisioningMode = IdentityAccountProvisioningMode.app_user;
  return {
    inOrganization: true,
    routes: (router: ConnectRouter) => {
      launcherRoutes(ANTHROPIC_ONLY, "member")(router);
      router.service(AgentQueryController, {
        getByReference: () => {
          throw new ConnectError("agent not found", Code.NotFound);
        },
      });
      router.service(OrganizationQueryController, {
        listMine: () => samples.organizationList(appUser ? [] : [ORGANIZATION]),
        get: () => ORGANIZATION,
      });
      router.service(IdentityAccountQueryController, { whoAmI: () => account });
    },
    render: () => (
      <div style={{ height: "calc(100vh - 48px)" }}>
        <AgentChat agent={`${ORGANIZATION.metadata!.slug}/${AGENT.slug}`} variant="page" />
      </div>
    ),
  };
}

/**
 * `<AgentChat>` exactly as `stigmer app-handover` writes it, on a new
 * conversation: the agent, the line
 * that keeps the conversation over a reload, then the seven lines that leave an app's users the
 * conversation, a message box and Send (sdk/typescript/src/app-handover.ts).
 */
export function agentChatHandoverScene(): Drawing {
  return {
    inOrganization: true,
    routes: (router: ConnectRouter) => {
      launcherRoutes(ANTHROPIC_ONLY, "member")(router);
      router.service(AgentQueryController, { getByReference: () => samples.agent(), get: () => samples.agent() });
      router.service(IdentityAccountQueryController, { whoAmI: () => ACCOUNT });
    },
    render: () => (
      <div style={{ height: "calc(100vh - 48px)" }}>
        <AgentChat
          agent={`${ORGANIZATION.metadata!.slug}/${AGENT.slug}`}
          rememberSession
          showInteractionModePicker={false}
          showModelSelector={false}
          enableWorkspace={false}
          enableFiles={false}
          showRunSettings={false}
          showSessionSummary={false}
          transcriptExport={false}
        />
      </div>
    ),
  };
}

/**
 * The handover's chat on a conversation an app's customer had: the bare
 * composer, and none of the run screen's summary or download, in a panel
 * docked beside the app's page. "How it got there" stays, as the handover
 * leaves it.
 */
export function agentChatCustomerScene(name: ScenarioName): Drawing {
  const scenario = scenarios[name];
  const session = scenario.session ?? samples.session();
  return {
    inOrganization: true,
    routes: sessionRoutes(scenario),
    liveRoutes: () => new LiveConversation(scenario).routes(),
    render: () =>
      productPage(
        <AgentChat
          agent={`${AGENT.org}/${AGENT.slug}`}
          org={session.metadata!.org}
          audience="endUser"
          variant="panel"
          defaultSessionId={session.metadata!.id}
          showInteractionModePicker={false}
          showModelSelector={false}
          enableWorkspace={false}
          enableFiles={false}
          showRunSettings={false}
          showSessionSummary={false}
          transcriptExport={false}
        />,
        true,
      ),
  };
}

/** The handover's chat as a page of its own, on a conversation: New conversation in a row above it. */
export function agentChatCustomerPageScene(name: ScenarioName): Drawing {
  const scenario = scenarios[name];
  const session = scenario.session ?? samples.session();
  return {
    inOrganization: true,
    routes: sessionRoutes(scenario),
    liveRoutes: () => new LiveConversation(scenario).routes(),
    render: () => (
      <div style={{ height: "calc(100vh - 48px)" }}>
        <AgentChat
          agent={`${AGENT.org}/${AGENT.slug}`}
          org={session.metadata!.org}
          defaultSessionId={session.metadata!.id}
          showInteractionModePicker={false}
          showModelSelector={false}
          enableWorkspace={false}
          enableFiles={false}
          showRunSettings={false}
          showSessionSummary={false}
          transcriptExport={false}
        />
      </div>
    ),
  };
}

/**
 * An app's customer whose agent runs a model the organization has no key
 * for, while another provider's is there: the plain sentence, or, where the
 * app offers the model picker, the line that asks them to pick another.
 */
export function agentChatMissingModelScene(offersPicker: boolean): Drawing {
  const agent = samples.agent();
  agent.spec!.harness = Harness.STIGMER;
  agent.spec!.runConfig = create(RunConfigSchema, { modelName: "gpt-5.2" });
  return {
    inOrganization: true,
    routes: (router: ConnectRouter) => {
      launcherRoutes(ANTHROPIC_ONLY, "member")(router);
      router.service(AgentQueryController, { getByReference: () => agent, get: () => agent });
      router.service(IdentityAccountQueryController, { whoAmI: () => ACCOUNT });
    },
    render: () => (
      <div style={{ height: "calc(100vh - 48px)" }}>
        <AgentChat
          agent={`${ORGANIZATION.metadata!.slug}/${AGENT.slug}`}
          showInteractionModePicker={false}
          showModelSelector={offersPicker}
          enableWorkspace={false}
          enableFiles={false}
          showRunSettings={false}
        />
      </div>
    ),
  };
}

/** The refusal a run gets when its organization has no key for its provider, as the server sends it: its reason names the organization and provider. */
const MISSING_KEY_COPY = "This organization has no Anthropic key, so the run was not started.";
const MISSING_KEY_REFUSAL = new StigmerError("failed-precondition", MISSING_KEY_COPY, Code.FailedPrecondition, {
  cause: new ConnectError(MISSING_KEY_COPY, Code.FailedPrecondition, undefined, [
    { desc: ErrorInfoSchema, value: { domain: "stigmer.ai", reason: "PROVIDER_KEY_REQUIRED", metadata: { org: "acme", provider: "anthropic" } } },
  ]),
});

/**
 * A missing model key, as the two kinds of reader see it: the Console's
 * people are asked to add one, with the way to Models & providers; an app's
 * customer reads that the assistant can't answer yet, with no link.
 */
export function providerKeyNoticeAudiencesScene(): Drawing {
  return {
    inOrganization: true,
    routes: () => {},
    render: () => (
      <div className="stg:mx-auto stg:flex stg:max-w-xl stg:flex-col stg:gap-6 stg:p-6">
        <ProviderKeyNotice error={MISSING_KEY_REFUSAL} />
        <ProviderKeyNotice error={MISSING_KEY_REFUSAL} audience="endUser" />
      </div>
    ),
  };
}
