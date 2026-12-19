// The channel app pages' screens, framed as the console's Settings frames a
// page. The bring-your-own-Slack-app page
// (docs/channels/bring-your-own-slack-app.mdx): Channel Apps with the
// register form filled with the page's bot name, and the registered app's
// detail panel with its Finish setup in Slack. The Meta app page
// (docs/channels/set-up-your-meta-app.mdx): the register form on WhatsApp,
// and, once registered, the new app's Finish setup in Meta with its callback
// URL and the verify token the form generated.
import type { ConnectRouter } from "@connectrpc/connect";
import { ChannelAppCommandController } from "@stigmer/apis/ai/stigmer/agentic/channelapp/v1/command_pb";
import { ChannelAppQueryController } from "@stigmer/apis/ai/stigmer/agentic/channelapp/v1/query_pb";
import { ChannelAppsSection } from "@stigmer/react-sdk/console";
import { ACME_BOOKS_SLACK_APP, META_APP } from "../docs-fixtures.ts";
import type { Drawing } from "./drawing.ts";
import { settingsScene } from "./settings-pages.tsx";

/**
 * What Channel Apps holds: none yet, the Slack page's app registered, or
 * none until the Meta page's form registers its WhatsApp app, which the
 * create answers with the app the server makes and the list then holds.
 */
export type ChannelAppsState = "none" | "slack-registered" | "whatsapp-registers";

/** Settings → Channel Apps in one of its {@link ChannelAppsState}s. */
export function channelAppsScene(state: ChannelAppsState): Drawing {
  let registered = state === "slack-registered" ? [ACME_BOOKS_SLACK_APP] : [];
  return {
    ...settingsScene(
      () => <ChannelAppsSection />,
      (router: ConnectRouter) => {
        router.service(ChannelAppQueryController, { list: () => ({ entries: [...registered] }) });
        if (state === "whatsapp-registers") {
          router.service(ChannelAppCommandController, {
            create: () => {
              registered = [META_APP];
              return META_APP;
            },
          });
        }
      },
    ),
    // Stigmer Cloud's API, the address the hosted console's request URLs name.
    publicBaseUrl: "https://api.stigmer.ai",
  };
}
