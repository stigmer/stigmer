// The pictures the site and the docs show: gallery scenes drawn sharp enough
// for a retina screen, approved in review like every other screenshot.
//
// An entry names a scene of the catalogue (catalog.ts), the CSS size it is
// drawn at, and optionally the rectangle inside it to keep, for a picture
// of one card rather than a whole screen. The suite's `shown` project draws
// each one at `SHOWN_SCALE` device pixels per CSS pixel and compares it with
// tests/__shown__/<name>.png; the site's build converts those files into the
// sizes it serves (site/scripts/generate-screens.ts), and `<Screen name>`
// embeds one by its name.
//
// It imports nothing, not even the catalogue's types: the site reads this
// file into its own build and typecheck, where the kit's sources do not
// load. `src/__tests__/shown.test.ts` holds every entry to the catalogue.

/** Device pixels per CSS pixel in a shown picture: the 1x and 2x files the site serves both come from it. */
export const SHOWN_SCALE = 2;

/** The colour mode every shown picture is drawn in: the site is dark only. */
export const SHOWN_MODE = "dark";

/** A size in CSS pixels. */
export interface ShownSize {
  readonly width: number;
  readonly height: number;
}

/** A rectangle in CSS pixels, from the top left of the drawn viewport. */
export interface ShownClip extends ShownSize {
  readonly x: number;
  readonly y: number;
}

/** One picture the site may show. */
export interface Shown {
  /** The handle pages use (`<Screen name="approval">`), kept apart from the scene so a scene can be swapped under it. */
  readonly name: string;
  /** The catalogue's scene it draws. */
  readonly scene: string;
  /** What the picture shows, as a reviewer would say it. */
  readonly title: string;
  /** The CSS size the scene is drawn at. */
  readonly viewport: ShownSize;
  /** The part of the viewport kept, when the picture is one card rather than the whole screen. */
  readonly clip?: ShownClip;
}

/** Every picture the site may show. */
export const SHOWN: readonly Shown[] = [
  {
    name: "approval",
    scene: "session-approval",
    title: "A tool call waits for approval, in the console's session view",
    viewport: { width: 1280, height: 800 },
  },
  {
    name: "asks-first",
    scene: "story-asks-first",
    title:
      "Northwind's ledger agent asks before it posts an adjustment, as the customer sees it",
    viewport: { width: 1280, height: 800 },
    // The agent's reason and the approval card, measured from the drawn
    // screen: the card spans x 288 to 992 and y 300 to 541, the reason sits
    // above it from y 201, and the turn's status bar starts at y 559.
    clip: { x: 272, y: 186, width: 736, height: 366 },
  },
  {
    name: "in-product",
    scene: "story-in-product",
    title:
      "Stigmer's chat panel docked beside a product's ledger screen for Northwind Books, its agent asking before it posts an adjustment",
    // Tall enough that the panel holds the whole conversation, from the
    // person's message to the composer, without scrolling.
    viewport: { width: 1280, height: 1000 },
    // The product's window, measured from the drawn screen: its ring at
    // x 23 and 1256, y 23 and 976; the page's margin around it is left off,
    // so the picture sits on the site's own ground.
    clip: { x: 23, y: 23, width: 1234, height: 954 },
  },
  {
    name: "in-product-panel",
    scene: "story-in-product",
    title: "Stigmer's chat panel inside a product, its agent asking before it posts an adjustment to Northwind's ledger",
    viewport: { width: 1280, height: 1000 },
    // The panel's column, measured from the drawn screen: its left border
    // at x 866, the window's ring at x 1256 and at y 23 and 976.
    clip: { x: 866, y: 23, width: 391, height: 954 },
  },
  // The homepage's first screen steps through one moment per hard part, the
  // ask (`in-product`) beneath the others. Every moment is drawn in the same
  // window as the ask, so each whole picture is the ask's size and each
  // narrow one its panel crop's: a moment that shows over another covers it
  // exactly (the site's hero test holds the sizes).
  {
    name: "own-computer",
    scene: "story-own-computer",
    title: "After the yes, Stigmer's panel hands back the variance report the agent wrote in its outputs folder, beside Northwind's ledger",
    viewport: { width: 1280, height: 1000 },
    // The product's window, as `in-product`: its ring at x 23 and 1256, y 23 and 976.
    clip: { x: 23, y: 23, width: 1234, height: 954 },
  },
  {
    name: "own-computer-panel",
    scene: "story-own-computer",
    title: "Stigmer's panel inside a product, handing back the variance report its agent wrote",
    viewport: { width: 1280, height: 1000 },
    // The panel's column, as `in-product-panel`: its left border at x 866.
    clip: { x: 866, y: 23, width: 391, height: 954 },
  },
  {
    name: "hours",
    scene: "story-hours",
    title: "Two hours into reconciling Northwind's year month by month, in Stigmer's panel beside the year's ledger",
    viewport: { width: 1280, height: 1000 },
    // The product's window, as `in-product`.
    clip: { x: 23, y: 23, width: 1234, height: 954 },
  },
  {
    name: "hours-panel",
    scene: "story-hours",
    title: "Stigmer's panel inside a product, two hours into reconciling Northwind's year, six months of nine done",
    viewport: { width: 1280, height: 1000 },
    // The panel's column, as `in-product-panel`.
    clip: { x: 866, y: 23, width: 391, height: 954 },
  },
  {
    name: "walls",
    scene: "story-walls",
    title: "Two customers of one product, Northwind Books and Fernhill Bakery, each asking the same agent about its own books in its own window",
    viewport: { width: 1280, height: 1000 },
    // Both windows, measured from the drawn screen: the first ring at x 23,
    // the second's right edge at x 1256, both from y 23 to 976.
    clip: { x: 23, y: 23, width: 1234, height: 954 },
  },
  {
    name: "walls-panel",
    scene: "story-walls",
    title: "Northwind's window with its own conversation, and Fernhill Bakery's window below it with its own",
    // Narrow enough that the windows stack, each its bar over its panel:
    // 437 less the page's 24 px margins is the panel crop's 389 px and the
    // ring's 1 px each side.
    viewport: { width: 437, height: 1000 },
    clip: { x: 23, y: 23, width: 391, height: 954 },
  },
  {
    name: "keys",
    scene: "story-keys",
    title: "The integrator's Stigmer console, Models & providers: Anthropic, OpenAI and Google on the organization's own keys",
    viewport: { width: 1280, height: 1000 },
    // The console's window, as `in-product`.
    clip: { x: 23, y: 23, width: 1234, height: 954 },
  },
  {
    name: "keys-panel",
    scene: "story-keys",
    title: "Models & providers on a phone's width: the integrator's own Anthropic key",
    // Narrow enough that the hub lays out as on a phone, framed as `walls-panel`.
    viewport: { width: 437, height: 1000 },
    clip: { x: 23, y: 23, width: 391, height: 954 },
  },
  // The docs' pictures: each the part of a console screen one step of a
  // docs page acts on, drawn at the console's desktop width so it lays out as
  // on the reader's screen, cropped so it shows near 1:1 in the docs column.
  // The routines page (docs/routines/run-an-agent-on-a-schedule.mdx).
  {
    name: "routine-new",
    scene: "routine-new",
    title: "New routine, filled in with the routines page's daily variance report: its Agent, the version it runs, message, every day at 09:00, Asia/Kolkata",
    // Tall enough that the whole form shows: it ends at y 1663.
    viewport: { width: 1280, height: 1720 },
    // The form, measured from the drawn screen: x 216 to 888, y 56 to 1663,
    // with 16 px of the page around it.
    clip: { x: 200, y: 40, width: 704, height: 1639 },
  },
  {
    name: "routine-disabled",
    scene: "routine-disabled",
    title: "The new routine's page: Routine is disabled, with Enable & run now beside its name",
    viewport: { width: 1280, height: 800 },
    // The banner, the header and the tabs, measured from the drawn screen:
    // the column spans x 216 to 1064, the banner starts at y 56 and the tabs
    // end at y 329.
    clip: { x: 200, y: 40, width: 880, height: 305 },
  },
  {
    name: "routine-history",
    scene: "routine-history",
    title: "The routine's History tab after Enable & run now: one start, Manual, by Ada Lovelace",
    viewport: { width: 1280, height: 800 },
    // The header, the tabs and the history, measured from the drawn screen:
    // the column spans x 216 to 1064, the history's table ends at y 284.
    clip: { x: 200, y: 40, width: 880, height: 260 },
  },
  // The agents page (docs/agents.mdx).
  {
    name: "agent",
    scene: "agent-profile-variance-reporter",
    title: "The agents page's variance-reporter on its page in the console: its header, what it is made of, and What it's told with its instructions",
    viewport: { width: 1280, height: 800 },
    // The header through What it's told, measured from the drawn screen: the
    // column spans x 216 to 1064, the header starts at y 56 and What it's
    // told ends at y 551.
    clip: { x: 200, y: 40, width: 880, height: 527 },
  },
  // The self-hosting pages (docs/guides/self-hosting/docker-compose.mdx and
  // kubernetes.mdx), which share both pictures; all-in-one.mdx shows the
  // first screen too. The first screen is also the one a new Organization on
  // Stigmer Cloud opens on, so a tester task embeds it too (`LINKED_OUTSIDE`),
  // and its name says neither audience.
  {
    name: "first-screen",
    scene: "launcher-first-question",
    title: "The console's first screen in a new Organization or on a new stack: What should your agent do for your users?, four example jobs, describe your own, just chat, and the coding agent's prompt open under them",
    // Taller than the other pictures: with the prompt open the column is
    // 802 px, more than an 800-high window holds.
    viewport: { width: 1280, height: 920 },
    // The first question's column alone, which reads no model readiness, so
    // it is what a self-hosted stack draws too: measured from the drawn
    // screen, x 260 to 1020, the heading at y 88, the open prompt's box
    // ending at y 890, with 16 px of the page around it.
    clip: { x: 244, y: 72, width: 792, height: 834 },
  },
  {
    name: "self-host-first-agent",
    scene: "library-agents-first",
    title: "Library, Agents after the self-hosting pages' first run: my-first-agent, its instructions under its name",
    viewport: { width: 1280, height: 800 },
    // The header, the search and the one row, measured from the drawn
    // screen: the column spans x 152 to 1128, the header starts at y 56 and
    // the row ends at y 256.
    clip: { x: 136, y: 40, width: 1008, height: 232 },
  },
  // The model keys page (docs/guides/integrations/model-provider-keys.mdx).
  {
    name: "model-key-connect",
    scene: "models-hub-connect",
    title: "Models & providers, Connect Anthropic open on the Anthropic card: the key to paste, its endpoint folded",
    // Tall enough that the open form's card shows whole.
    viewport: { width: 1280, height: 1000 },
    // The page's header and the Anthropic card with its form, measured from
    // the drawn screen: the column spans x 216 to 1064, the header starts at
    // y 56 and the card ends at y 492, 12 px above the OpenAI card, so 8 px
    // of the page are kept under it.
    clip: { x: 200, y: 40, width: 880, height: 460 },
  },
  {
    name: "model-key-saved",
    scene: "models-hub-key-saved",
    title: "Models & providers after Add a key: the Anthropic key saved and Checked with Anthropic, OpenAI and Google still to connect",
    // Tall enough that the three provider cards show whole.
    viewport: { width: 1280, height: 1000 },
    // The page's header and the three provider cards, measured from the
    // drawn screen: the column spans x 216 to 1064, the header starts at
    // y 56 and the Google card ends at y 786.
    clip: { x: 200, y: 40, width: 880, height: 762 },
  },
  // The skills page (docs/skills.mdx).
  {
    name: "skill",
    scene: "skill-detail",
    title: "The skills page's variance-report Skill on its page in the console: What every agent sees over Used by and What it teaches",
    viewport: { width: 1280, height: 900 },
    // The header, the facts, What every agent sees, Used by and the top of
    // What it teaches, measured from the drawn screen: the column spans
    // x 216 to 1064.
    clip: { x: 200, y: 40, width: 880, height: 801 },
  },
  // The environments page (docs/environments/set-up-an-environment.mdx).
  {
    name: "environment-new",
    scene: "environment-new",
    title: "New environment, filled in with data-science: limited to api.github.com and our-api.example.com, poppler-utils from apt, pandas and sqlalchemy from pip",
    // Tall enough that the whole form shows: it ends at y 1017.
    viewport: { width: 1280, height: 1080 },
    // The form, measured from the drawn screen: x 216 to 888, y 56 to 1017.
    clip: { x: 200, y: 40, width: 704, height: 993 },
  },
  {
    name: "agent-environment",
    scene: "environment-agent",
    title: "The data team's Agent's Where it works: its computer, its Environment Data science with its edit button, and its run defaults",
    // Tall enough to hold the group: it ends at y 1321.
    viewport: { width: 1280, height: 1360 },
    // Where it works, measured from the drawn screen: x 216 to 1064, y 1033
    // to 1321 (Tools above it offers Choose tools).
    clip: { x: 200, y: 1017, width: 880, height: 320 },
  },
  {
    name: "run-settings",
    scene: "environment-run-settings",
    title: "A conversation's Run settings, opened from the composer's configure button: Environment data-science, the agent's default",
    viewport: { width: 1280, height: 800 },
    // The Run settings panel and the composer's buttons under it, measured
    // from the drawn screen: the panel spans x 927 to 1228 and y 518 to 715,
    // the composer ends at y 764.
    clip: { x: 860, y: 502, width: 400, height: 278 },
  },
  // The channel pages (docs/channels/). A dialog is drawn in a window
  // tall enough to hold it whole, and kept with 8 px of the dimmed page
  // around its ring, measured from the drawn screen.
  {
    name: "channels-add",
    scene: "channel-add",
    title: "The agent's Where it runs → Channels with its chat link, Add channel open on Chat link, Slack and WhatsApp",
    viewport: { width: 1280, height: 800 },
    // The room's header row from y 317 and the chat link card to y 559, x 428 to 1064; the menu at x 840 to 1064, y 352 to 445, over them.
    clip: { x: 420, y: 309, width: 652, height: 258 },
  },
  {
    name: "chat-link-link",
    scene: "channel-chat-link",
    title: "The chat link's dialog on its Link tab: Anyone with the link can chat, the public link with Copy and Open, Reset link and Tool credentials",
    viewport: { width: 1280, height: 1000 },
    // The dialog: x 384 to 896, y 36 to 964.
    clip: { x: 376, y: 28, width: 528, height: 944 },
  },
  {
    name: "chat-link-card",
    scene: "channel-list",
    title: "The chat link's card in Where it runs → Channels: Active, Anyone with the link and who made it when, the on switch and its menu, the version it runs with Change version, then Conversations and Copy link",
    viewport: { width: 1280, height: 900 },
    // The first card: x 428 to 1064, y 395 to 559; the clip stops in the gap below it.
    clip: { x: 420, y: 387, width: 652, height: 177 },
  },
  {
    name: "chat-link-embed",
    scene: "channel-chat-link-embed",
    title: "The chat link's dialog on its Embed tab: the two-line snippet with Copy, and https://acme.com under Allowed embed origins",
    viewport: { width: 1280, height: 1000 },
    // The dialog: x 384 to 896, y 106 to 895.
    clip: { x: 376, y: 97, width: 528, height: 806 },
  },
  {
    name: "embed-widget",
    scene: "story-embed",
    title: "The embedded chat on a help page of acme.com: the variance reporter's name and description over Chat with variance-reporter, at 400×600",
    // Narrow enough that the host page's text sits beside the widget without a gulf between them.
    viewport: { width: 1000, height: 712 },
    // The host page's window, its ring at x 23 and 977, y 23 and 689.
    clip: { x: 23, y: 23, width: 954, height: 666 },
  },
  {
    name: "connect-slack",
    scene: "channel-connect-slack",
    title: "Connect to Slack: Channel name variance-reporter-slack, Connect as the platform Stigmer app, the version it runs, and Tool credentials",
    viewport: { width: 1280, height: 1300 },
    // The dialog, with its Version field: x 416 to 864, y 176 to 1124.
    clip: { x: 408, y: 168, width: 464, height: 964 },
  },
  {
    name: "slack-card",
    scene: "channel-list",
    title: "The Slack channel's card: variance-reporter-slack, Installed, Acme's workspace and who made it when, on the agent's current version, with Conversations",
    viewport: { width: 1280, height: 900 },
    // The second card: x 428 to 1064, y 568 to 732; the clip stops in the gaps between the cards.
    clip: { x: 420, y: 564, width: 652, height: 172 },
  },
  {
    name: "connect-whatsapp",
    scene: "channel-connect-whatsapp",
    title: "Connect to WhatsApp: variance-reporter-whatsapp, phone number ID 106540352242922, Connect as Acme WhatsApp, the version it runs, and Tool credentials",
    viewport: { width: 1280, height: 1300 },
    // The dialog, with its Version field: x 416 to 864, y 123 to 1177.
    clip: { x: 408, y: 115, width: 464, height: 1070 },
  },
  {
    name: "whatsapp-card",
    scene: "channel-list",
    title: "The WhatsApp channel's card: variance-reporter-whatsapp, Installed, its number and verified business name through Acme WhatsApp and who made it when, on the agent's current version, with Conversations",
    // Tall enough for the third card, which ends at y 905.
    viewport: { width: 1280, height: 960 },
    // The third card: x 428 to 1064, y 741 to 905; the clip stops in the gaps round the card.
    clip: { x: 420, y: 737, width: 652, height: 177 },
  },
  {
    name: "channel-app-new",
    scene: "channel-app-new",
    title: "Settings, Channel Apps, the register form: Provider Slack, Name Acme Books, the Slack app manifest for that name, and the three credentials",
    // Tall enough for the whole form: it ends at y 932.
    viewport: { width: 1280, height: 1000 },
    // The form's card: x 152 to 1128, from y 176.
    clip: { x: 144, y: 168, width: 992, height: 776 },
  },
  {
    name: "channel-app-setup",
    scene: "channel-app-setup",
    title: "The Acme Books app's panel: its slug, and Finish setup in Slack with the Events request URL to copy",
    viewport: { width: 1280, height: 800 },
    // The panel's card from y 176 through the Events request URL row; the
    // OAuth redirect row below it names the drawing machine's own address.
    clip: { x: 144, y: 168, width: 992, height: 338 },
  },
  {
    name: "conversations-needs-human",
    scene: "channel-conversations-needs-human",
    title: "Conversations on Needs a person: Northwind Books, its escalation notice with Take over, and the conversation as the customer's phone shows it",
    // Narrow enough to show near 1:1 in the docs column; as tall as the
    // scene's workbench, which fits the whole conversation.
    viewport: { width: 1000, height: 1048 },
    // The workbench: x 24 to 976, y 24 to 1024.
    clip: { x: 24, y: 24, width: 952, height: 1000 },
  },
  {
    name: "conversation-taken-over",
    scene: "channel-conversation-taken-over",
    title: "Conversations: you have Northwind's conversation, the platform's acknowledgment sent, Hand back to the agent, and a reply typed",
    // As `conversations-needs-human`, taller for the messages since.
    viewport: { width: 1000, height: 1188 },
    // The workbench: x 24 to 976, y 24 to 1164.
    clip: { x: 24, y: 24, width: 952, height: 1140 },
  },
  {
    name: "service-account-new",
    scene: "access-service-account-new",
    title: "Settings, Service accounts, New service account: Name ci-deploy and the role picker with Member chosen",
    viewport: { width: 1280, height: 800 },
    // The form's card: x 152 to 1128, y 176 to 461.
    clip: { x: 144, y: 168, width: 992, height: 301 },
  },
  {
    name: "service-account-first-key",
    scene: "access-service-account-first-key",
    title: "ci-deploy created with the Member role: its first key named github-actions, 90 days chosen, Create key and Not now",
    viewport: { width: 1280, height: 800 },
    // The form's card: x 152 to 1128, y 176 to 456.
    clip: { x: 144, y: 168, width: 992, height: 296 },
  },
  {
    name: "service-account-key-revealed",
    scene: "access-service-account-key-revealed",
    title: "github-actions's key shown once, with Copy",
    viewport: { width: 1280, height: 800 },
    // The alert's card: x 152 to 1128, y 176 to 358.
    clip: { x: 144, y: 168, width: 992, height: 198 },
  },
  {
    name: "service-account-detail",
    scene: "access-service-account-detail",
    title: "ci-deploy's page: Rename, its Organization role, API keys with github-actions's expiry and last use, New key, and Delete service account",
    viewport: { width: 1280, height: 800 },
    // The panel's card: x 152 to 1128, y 176 to 732.
    clip: { x: 144, y: 168, width: 992, height: 572 },
  },
  {
    name: "oauth-app-new",
    scene: "access-oauth-app-new",
    title: "Settings, OAuth apps, New OAuth app filled for Slack, its advanced settings open",
    // Tall enough for the whole form: it ends at y 1394.
    viewport: { width: 1280, height: 1440 },
    // The form's card: x 152 to 1128, from y 136.
    clip: { x: 144, y: 128, width: 992, height: 1274 },
  },
  // The console install page (docs/plugins/install-from-the-console.mdx),
  // which names no plugin in the sections these show, so they draw the
  // gallery's acme ledger tools.
  {
    name: "marketplace-sources",
    scene: "marketplace-admin",
    title: "Marketplace: All sources and the official stigmer catalogue as chips, Manage sources, the search, and the first row of cards beside Upload a plugin",
    viewport: { width: 1280, height: 800 },
    // The header through the first row of cards, measured from the drawn
    // screen: the column spans x 152 to 1128, the header starts at y 56 and
    // the first row ends at y 436.
    clip: { x: 136, y: 40, width: 1008, height: 404 },
  },
  {
    name: "plugin-upload-drop",
    scene: "marketplace-upload",
    title: "The Marketplace's Upload a plugin dialog: the drop zone, Choose a folder and Choose a .zip",
    viewport: { width: 1280, height: 800 },
    // The dialog: x 384 to 896, y 201 to 599.
    clip: { x: 376, y: 193, width: 528, height: 414 },
  },
  {
    name: "plugin-upload-preview",
    scene: "plugin-upload-chosen",
    title: "Install ledger-tools: the preview of ledger-tools-1.3.0.zip, its name, version and format, and what it installs, with Install",
    viewport: { width: 1280, height: 800 },
    // From the preview's heading at y 162 to the buttons' foot at y 658.
    clip: { x: 136, y: 150, width: 1008, height: 524 },
  },
  {
    name: "plugin-upload-replace",
    scene: "plugin-upload-installed",
    title: "The same preview over another version acme holds: 'ledger-tools' is already installed at another version, and Replace with 1.3.0",
    // Tall enough for the buttons under the notice: they end at y 774.
    viewport: { width: 1280, height: 840 },
    // The notice from y 622 and the buttons under it.
    clip: { x: 136, y: 606, width: 1008, height: 184 },
  },
  {
    name: "plugin-page",
    scene: "plugin-detail",
    title: "The ledger-tools plugin's page after the install: Use this plugin, its server Signed in with Check tools, and its two keys, one saved in My vault",
    viewport: { width: 1280, height: 800 },
    // The header through Keys, measured from the drawn screen: the column
    // spans x 216 to 1064, the header starts at y 56 and Keys ends at y 648.
    clip: { x: 200, y: 40, width: 880, height: 624 },
  },
  {
    name: "plugin-tools",
    scene: "plugin-detail-tools",
    title: "The ledger-tools server's row after Check tools: read_postings, and post_adjustment marked Destructive",
    viewport: { width: 1280, height: 800 },
    // The MCP servers section: x 216 to 1064, y 351 to 582.
    clip: { x: 200, y: 335, width: 880, height: 263 },
  },
  {
    name: "plugin-change-address",
    scene: "plugin-detail-change-address",
    title: "Change ledger-tools: the form started from the plugin's files, its name fixed, its URL, description and headers to change",
    viewport: { width: 1280, height: 800 },
    // The dialog: x 416 to 864, y 71 to 729.
    clip: { x: 408, y: 63, width: 464, height: 674 },
  },
  // The MCP server page (docs/guides/integrations/connect-an-mcp-server.mdx);
  // the OAuth page (oauth-for-tools.mdx) shows `plugin-signed-in` too.
  {
    name: "mcp-server-add",
    scene: "library-plugins-add-mcp",
    title: "Library, Plugins, Add MCP server filled in: Name linear, URL https://mcp.linear.app/mcp, no description or header, and Add",
    viewport: { width: 1280, height: 800 },
    // The dialog: x 416 to 864, y 133 to 667.
    clip: { x: 408, y: 125, width: 464, height: 550 },
  },
  {
    name: "plugin-signed-in",
    scene: "plugin-detail-linear",
    title: "The linear plugin's server row reading Signed in, and its login key LINEAR_ACCESS_TOKEN saved in My vault by the sign-in",
    viewport: { width: 1280, height: 800 },
    // MCP servers and Keys: x 216 to 1064, y 323 to 570.
    clip: { x: 200, y: 307, width: 880, height: 279 },
  },
  // The hooks page (docs/plugins/use-hooks.mdx).
  {
    name: "plugin-hooks",
    scene: "plugin-detail-hooks",
    title: "hookify's Hooks: Before a tool call and After a tool call on every tool, each command with its timeout, and its Stop and UserPromptSubmit hooks under Not run on Stigmer",
    // Tall enough for the Hooks section: it ends at y 997.
    viewport: { width: 1280, height: 1040 },
    // The Hooks section: x 216 to 1064, y 652 to 997.
    clip: { x: 200, y: 636, width: 880, height: 377 },
  },
  {
    name: "plugin-added-to-agent",
    scene: "plugin-detail-hooks-added",
    title: "Add hookify to an agent, done: Added hookify to variance-reporter.",
    viewport: { width: 1280, height: 800 },
    // The dialog: x 416 to 864, y 280 to 520.
    clip: { x: 408, y: 272, width: 464, height: 256 },
  },
  // The evals page (docs/guides/evals/test-with-evals.mdx).
  {
    name: "eval-make-test-case",
    scene: "session-finished-make-test-case-variance-reporter-evals",
    title: "Make a test case under a run's answer: What should a good answer do? filled in, What went wrong, Saved to this agent's cases, Save the test and Download as a folder",
    // Tall enough for the whole conversation, so the panel never scrolls
    // under the composer: the page ends at y 1160.
    viewport: { width: 1280, height: 1200 },
    // From y 240, below the answer's last line: its row of actions and the
    // panel under it, from the answer's left edge across its width, to
    // y 748. The answer's words above are the gallery's conversation, not
    // the page's, so they are left out.
    clip: { x: 272, y: 240, width: 736, height: 520 },
  },
  {
    name: "eval-run-form",
    scene: "agent-quality-variance-reporter-run",
    title: "The variance reporter's Quality tab, Run evals: This agent's cases (3) checked under Which ones? and its plugins' cases left to pick, the run it starts in a sentence, More options, Cancel and Run 3",
    viewport: { width: 1280, height: 900 },
    // The pop-up, centred on the page: x 352 to 928, y 245 to 655.
    clip: { x: 336, y: 229, width: 608, height: 442 },
  },
  // The start-from-another-system page (docs/routines/start-a-routine-from-another-system.mdx).
  {
    name: "routine-api-call",
    scene: "routine-api-triage",
    title: "triage-new-alerts' API tab: the call to api.stigmer.ai with the routine's ID and a note, and Who may call it with Create a service account and Give it Participant",
    viewport: { width: 1280, height: 800 },
    // The tabs and the API tab: x 216 to 1064, the tabs from y 140, the last line ending at y 681.
    clip: { x: 200, y: 132, width: 880, height: 566 },
  },
  {
    name: "routine-service-account-key",
    scene: "routine-api-service-account-created",
    title: "Create a service account, done: API key created: alerting-tool, shown once, with Copy",
    viewport: { width: 1280, height: 800 },
    // The dialog: x 416 to 864, y 282 to 518.
    clip: { x: 408, y: 274, width: 464, height: 252 },
  },
  {
    name: "routine-participant",
    scene: "routine-api-participant",
    title: "Manage access on triage-new-alerts: Ada Lovelace its owner, and the alerting service account as Participant",
    viewport: { width: 1280, height: 800 },
    // The dialog: x 416 to 864, y 228 to 573.
    clip: { x: 408, y: 220, width: 464, height: 361 },
  },
  {
    name: "routine-history-call",
    scene: "routine-history-alerting",
    title: "triage-new-alerts' History: one start, Started, by alerting",
    viewport: { width: 1280, height: 800 },
    // The routine's header and its History: x 216 to 1064, y 56 to 267.
    clip: { x: 200, y: 40, width: 880, height: 243 },
  },
  // The Meta app page (docs/channels/set-up-your-meta-app.mdx).
  {
    name: "channel-app-whatsapp-form",
    scene: "channel-app-new-whatsapp",
    title: "Channel apps, the register form on WhatsApp: Name Acme WhatsApp, App ID, App secret and Access token to paste, and the Verify token generated for you",
    // Tall enough for the whole form: it ends at y 899.
    viewport: { width: 1280, height: 960 },
    // The page's heading and the form: x 152 to 1128, y 56 to 899.
    clip: { x: 136, y: 40, width: 1008, height: 876 },
  },
  {
    name: "channel-app-finish-meta",
    scene: "channel-app-whatsapp-registered",
    title: "Acme WhatsApp registered: the Callback URL and the Verify token to copy into Meta, each with Copy",
    viewport: { width: 1280, height: 800 },
    // The window scrolls to the panel once the app is registered. The two
    // rows under Finish setup in Meta (its card x 152 to 1128, ending at
    // y 403), from the Callback URL's label at y 259: the hint above them,
    // ending at y 240, names an older place in Meta's dashboard than the
    // page does, so it is left out until the kit's words follow Meta's.
    clip: { x: 144, y: 249, width: 992, height: 162 },
  },
  // The proactive messaging page (docs/channels/send-proactive-messages-with-templates.mdx).
  {
    name: "channel-templates",
    scene: "channel-templates",
    title: "Templates for isc-whatsapp: fee_reminder approved and ready to send, and an approved video-header template not sendable yet",
    viewport: { width: 1280, height: 800 },
    // The dialog: x 304 to 976, y 226 to 575.
    clip: { x: 296, y: 218, width: 688, height: 365 },
  },
  // The access history page (docs/guides/authentication/access-history.mdx).
  {
    name: "access-history",
    scene: "settings-access-history-docs",
    title: "Settings, Access history: Ana Silva removed Raj Patel's Member role on organization acme, entries older than 365 days removed, and Load more",
    viewport: { width: 1280, height: 800 },
    // The page: x 152 to 1128, its heading from y 56, Load more ending at y 292.
    clip: { x: 136, y: 40, width: 1008, height: 268 },
  },
  // The embed page (docs/getting-started/embed-agent.mdx).
  {
    name: "embedding-sign-in",
    scene: "settings-org-embedding",
    title: "Settings, Embedding: Sign-in from your product, Create accounts on sign-in on and the sign-in role Member",
    viewport: { width: 1280, height: 800 },
    // The page's heading and its first card: x 152 to 1128, y 56 to 395.
    clip: { x: 136, y: 40, width: 1008, height: 371 },
  },
  // The one-organization-per-customer page (docs/getting-started/one-organization-per-customer.mdx).
  {
    name: "share-with-child-organizations",
    scene: "agent-profile-variance-reporter-share-children",
    title: "The variance reporter's Manage access after Make Child organizations: General access reads Child organizations",
    viewport: { width: 1280, height: 800 },
    // The dialog: x 416 to 864 from y 179; its General access ends at the divider, y 348.
    clip: { x: 408, y: 171, width: 464, height: 177 },
  },
  // The operations page (docs/guides/self-hosting/operations.mdx).
  {
    name: "help-link",
    scene: "frame-help",
    title: "The deployment's help link as the top bar's help icon, and Stuck? Ask IT on Slack under a failure note",
    viewport: { width: 1280, height: 800 },
    // The bar, y 24 to 72 across x 24 to 1256, down to the failure note's foot at y 400.
    clip: { x: 16, y: 16, width: 1248, height: 400 },
  },
  // The editor page (docs/guides/editors/connect-mcp.mdx).
  {
    name: "api-key-created",
    scene: "settings-api-keys-created",
    title: "Settings, API keys: API key created: my-editor, its key starting with stk_, shown once, with Copy",
    viewport: { width: 1280, height: 800 },
    // The page's heading and the alert: x 152 to 1128, y 56 to 270.
    clip: { x: 136, y: 40, width: 1008, height: 246 },
  },
  // The tester task's set-up (`LINKED_OUTSIDE`), which no docs page teaches.
  {
    name: "my-vault-secret",
    scene: "settings-vaults-my-secret",
    title: "Settings, Vaults in a new Organization: My vault holding one secret, CANARY, and no shared vault yet",
    viewport: { width: 1280, height: 800 },
    // The page's header and My vault, measured from the drawn screen: the
    // column spans x 152 to 1128, the header starts at y 56 and My vault's
    // Logins end at y 479.
    clip: { x: 136, y: 40, width: 1008, height: 455 },
  },
];

/**
 * The pictures a page outside the site embeds by its served address
 * (`https://stigmer.ai/screens/<name>-1x.webp`), each with where it is
 * embedded. Nothing else ties such a page to a name, and the site stops
 * serving the files of a name `SHOWN` drops, so renaming or dropping one of
 * these would break that page's picture without a signal:
 * `src/__tests__/shown.test.ts` holds every name here to `SHOWN`. To move
 * one, keep the old entry until the new name's files are served, point the
 * outside page at them, then drop the old entry and move this record. The
 * page's own words (its alt text, the names it prints) are not held to the
 * picture.
 */
export const LINKED_OUTSIDE: Readonly<Record<string, string>> = {
  "model-key-saved": "github.com/stigmer/stigmer/issues/3586, set-up step 2",
  "first-screen": "github.com/stigmer/stigmer/issues/3586, set-up step 3",
  "my-vault-secret": "github.com/stigmer/stigmer/issues/3586, set-up step 4",
};

/** The CSS size of one shown picture: its clip, or the whole viewport. */
export function shownSize(shown: Shown): ShownSize {
  const { width, height } = shown.clip ?? shown.viewport;
  return { width, height };
}
