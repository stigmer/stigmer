// The values a docs page prints and its pictures draw, one example per page.
//
// A docs page that shows a screen names things: a routine called
// `daily-variance-report`, its message, its time zone. The scene that draws
// the page's picture builds its fixtures from this file, and the acts that
// fill a form type these values, so the picture can show nothing its page
// does not say. The site's `docs-screens` test holds every value here to its
// page's source (whitespace collapsed, since a sentence wraps across MDX
// lines): a page edited without this file, or this file without its page,
// fails in the docs lane before the picture goes stale.
//
// A control the page tells its reader to press or fill, in bold, is a value
// too, named `…Label`: the scene's act reaches the control by it, matched
// whole unless the control's name carries more than the page's word, and
// the check holds it to the page's bold. A renamed button then fails its
// picture's case or the page's check, whichever side moved.
//
// It imports nothing: the catalogue (read under Node) and the site's tests
// read it, where the kit's sources do not load.

/** One page's example: the page, and each value it prints that its pictures draw. */
export interface DocsExample {
  /** The page, as its path under docs/ without the extension. */
  readonly page: string;
  /** Each value, by what it is; a list is several values, each printed on the page. */
  readonly [value: string]: string | readonly string[];
}

/** `docs/routines/run-an-agent-on-a-schedule.mdx`: the routine it makes, in the console and as a file. */
export const ROUTINE_EXAMPLE = {
  page: "routines/run-an-agent-on-a-schedule",
  org: "acme",
  name: "daily-variance-report",
  agent: "variance-reporter",
  message: "Report yesterday's ledger variances against budget, and save the report as variances.csv.",
  cron: "0 9 * * *",
  timeZone: "Asia/Kolkata",
  nameLabel: "Name",
  messageLabel: "Message",
  timeZoneLabel: "Time zone",
} as const satisfies DocsExample;

/**
 * `docs/routines/start-a-routine-from-another-system.mdx`: the triage
 * routine an alerting tool starts, the address and ID its call names, the
 * service account the tool calls as with its first key and its grant, and
 * the controls of the routine's API and History tabs.
 */
export const ROUTINE_API_EXAMPLE = {
  page: "routines/start-a-routine-from-another-system",
  routine: "triage-new-alerts",
  routineId: "rtn_01j9z3k8f2q4m6n7p8r9s0t1v2",
  message: "Investigate the alert in the note and post what you find in #on-call.",
  note: "Sentry alert SEN-4521 fired",
  address: "https://api.stigmer.ai",
  account: "alerting",
  role: "Viewer",
  key: "alerting-tool",
  grant: "Participant",
  apiTabLabel: "API",
  createLabel: "Create a service account",
  participantLabel: "Give it Participant",
  historyLabel: "History",
} as const satisfies DocsExample;

/** `docs/agents.mdx`: the Agent its YAML prints, which its detail page renders field by field. */
export const AGENT_EXAMPLE = {
  page: "agents",
  name: "variance-reporter",
  description: "Turns a customer's ledger into a variance report.",
  instructions: [
    "You review a customer's quarterly ledger and report how each account did against its budget.",
    "Read the ledger with the ledger tools, map each line to the customer's chart of accounts, and lay out the report the way the variance-report Skill says.",
    "When an account needs a correcting entry, propose it with post_adjustment, which waits for a person's yes before anything is posted.",
  ],
  skills: ["variance-report", "chart-of-accounts"],
  plugin: "ledger",
  tools: ["Read", "Grep", "mcp__plugin_ledger_ledger"],
  envNames: ["LEDGER_API_URL", "LEDGER_API_KEY"],
  envDescriptions: ["Base URL of the ledger API", "API key for the ledger API"],
} as const satisfies DocsExample;

/** `docs/skills.mdx`: the Skill it prints as one SKILL.md, whose page shows the description over the body. */
export const SKILL_EXAMPLE = {
  page: "skills",
  name: "variance-report",
  description:
    "How to lay out a variance report and which variances to flag. Use when a customer asks for a variance report, or hands over a ledger to review against its budget.",
  skillMd: "---\nname: variance-report\ndescription: >\n  How to lay out a variance report and which variances to flag. Use when a\n  customer asks for a variance report, or hands over a ledger to review against\n  its budget.\n---\n\n# Variance report\n\n## What to flag\n\n- Flag every account more than 10% over or under its budget.\n- Flag any account more than 5,000 over or under, whatever its percentage.\n- Revenue under budget is always flagged, even by 1%.\n\n## Layout\n\nSave the report as `variance-report.md`, laid out like\n`references/report-template.md`:\n\n- a two-sentence summary of the quarter;\n- one table of every account (budget, actual, variance in money and as a\n  percentage), flagged accounts first;\n- one line under the table for each flagged account, saying what could explain\n  it.\n\n## When the ledger doesn't add up\n\n- An account with no budget is listed but not flagged; say so in its line.\n- If the totals don't match the ledger's own total row, stop and say which rows\n  differ instead of writing the report.\n",
} as const satisfies DocsExample;

/**
 * `docs/environments/set-up-an-environment.mdx`: the Environment it
 * makes, in the console and as a file, the data team's Agent it becomes the
 * default of, and how a conversation names it.
 */
export const ENVIRONMENT_EXAMPLE = {
  page: "environments/set-up-an-environment",
  name: "Data science",
  slug: "data-science",
  description: "pandas and poppler, GitHub and our API only",
  hosts: ["api.github.com", "our-api.example.com"],
  apt: ["poppler-utils"],
  pip: ["pandas", "sqlalchemy==2.0.30"],
  agent: "data-analyst",
  conversationRow: "data-science · the agent's default",
  nameLabel: "Name",
  networkLabel: "Limited to listed websites",
  hostsLabel: "Websites",
  aptLabel: "apt (Debian packages)",
  pipLabel: "pip (Python packages)",
  configureLabel: "Configure agent, tools, and skills",
  runSettingsLabel: "Run settings",
} as const satisfies DocsExample;

/** `docs/channels/create-a-chat-link.mdx`: the chat link it makes, by its permanent ID. */
export const CHAT_LINK_EXAMPLE = {
  page: "channels/create-a-chat-link",
  channelId: "chn_01j9z3k8f2q4m6n7p8r9s0t1v2",
  link: "https://app.stigmer.ai/chat/chn_01j9z3k8f2q4m6n7p8r9s0t1v2",
  origin: "https://acme.com",
  addLabel: "Add channel",
  editLabel: "Edit",
} as const satisfies DocsExample;

/** `docs/channels/embed-an-agent.mdx`: the snippet it pastes and the site it lets embed. */
export const EMBED_EXAMPLE = {
  page: "channels/embed-an-agent",
  script: '<script src="https://app.stigmer.ai/embed.js" async></script>',
  element: '<stigmer-agent channel="chn_01j9z3k8f2q4m6n7p8r9s0t1v2"></stigmer-agent>',
  origin: "https://acme.com",
  editLabel: "Edit",
  embedLabel: "Embed",
} as const satisfies DocsExample;

/** `docs/channels/connect-slack.mdx`: the variance reporter's Slack channel and the vault its tools use, as its manifest prints them. */
export const SLACK_EXAMPLE = {
  page: "channels/connect-slack",
  agent: "variance-reporter",
  channel: "variance-reporter-slack",
  vault: "ledger-keys",
  addLabel: "Add channel",
  slackLabel: "Slack",
} as const satisfies DocsExample;

/**
 * `docs/channels/set-up-your-meta-app.mdx`: the Meta app it registers, by
 * the name the form takes, and the controls of the register form and of the
 * Finish setup in Meta panel it opens.
 */
export const META_APP_SETUP_EXAMPLE = {
  page: "channels/set-up-your-meta-app",
  name: "Acme WhatsApp",
  newLabel: "New channel app",
  providerLabel: "Provider",
  whatsappLabel: "WhatsApp",
  nameLabel: "Name",
  registerLabel: "Register channel app",
  finishLabel: "Finish setup in Meta",
  callbackLabel: "Callback URL",
  verifyLabel: "Verify token",
} as const satisfies DocsExample;

/**
 * `docs/channels/connect-whatsapp.mdx`: the WhatsApp channel, its number's
 * ID, and the Meta app it answers through, by its slug as the manifest
 * names it and by the name the Meta page registered it with, as the
 * console shows it.
 */
export const WHATSAPP_EXAMPLE = {
  page: "channels/connect-whatsapp",
  agent: "variance-reporter",
  channel: "variance-reporter-whatsapp",
  phoneNumberId: "106540352242922",
  app: "acme-whatsapp",
  appName: META_APP_SETUP_EXAMPLE.name,
  vault: "ledger-keys",
  addLabel: "Add channel",
  whatsappLabel: "WhatsApp",
  phoneNumberIdLabel: "Phone number ID",
  connectAsLabel: "Connect as",
} as const satisfies DocsExample;

/** `docs/channels/bring-your-own-slack-app.mdx`: the Slack app it registers, by the bot name the workspace mentions. */
export const SLACK_APP_EXAMPLE = {
  page: "channels/bring-your-own-slack-app",
  name: "Acme Books",
  newLabel: "New channel app",
  nameLabel: "Name",
} as const satisfies DocsExample;

/**
 * `docs/channels/send-proactive-messages-with-templates.mdx`: the WhatsApp
 * channel its manifest turns proactive messaging on for, and where its
 * reader opens the channel's templates.
 */
export const PROACTIVE_EXAMPLE = {
  page: "channels/send-proactive-messages-with-templates",
  channel: "isc-whatsapp",
  app: "isc-whatsapp-app",
  channelsLabel: "Channels",
  templatesLabel: "Templates",
} as const satisfies DocsExample;

/** `docs/channels/take-over-conversations.mdx`: what its pictures show the platform and the controls saying. */
export const TAKE_OVER_EXAMPLE = {
  page: "channels/take-over-conversations",
  acknowledgment: "Someone from our team is looking at this and will reply here.",
  takeOverLabel: "Take over",
  handBackLabel: "Hand back to the agent",
  filterLabel: "Needs a person",
} as const satisfies DocsExample;

/**
 * `docs/guides/authentication/service-accounts.mdx`: the CI job's service
 * account, its role, and its first key with the lifetime the page's CLI line
 * gives it.
 */
export const SERVICE_ACCOUNT_EXAMPLE = {
  page: "guides/authentication/service-accounts",
  name: "ci-deploy",
  role: "Member",
  key: "github-actions",
  newLabel: "New service account",
  expiryLabel: "90 days",
  createKeyLabel: "Create key",
} as const satisfies DocsExample;

/**
 * `docs/guides/authentication/access-history.mdx`: the change its export
 * prints as JSON, as the console's list reads it, and how long the server
 * keeps the history.
 */
export const ACCESS_HISTORY_EXAMPLE = {
  page: "guides/authentication/access-history",
  actor: "Ana Silva",
  principal: "Raj Patel",
  role: "Member",
  sequence: "42",
  occurredAt: "2026-10-09T14:03:11.402Z",
  retention: "365 days",
  loadMoreLabel: "Load more",
} as const satisfies DocsExample;

/** `docs/guides/editors/connect-mcp.mdx`: the editor's API key, by the name it gives it, shown once. */
export const API_KEY_EXAMPLE = {
  page: "guides/editors/connect-mcp",
  name: "my-editor",
  prefix: "stk_",
  apiKeysLabel: "API keys",
  newLabel: "New API key",
} as const satisfies DocsExample;

/** `docs/guides/integrations/bring-your-own-oauth.mdx`: the Slack app its YAML registers, as the form takes it. */
export const OAUTH_APP_EXAMPLE = {
  page: "guides/integrations/bring-your-own-oauth",
  name: "Slack",
  provider: "Slack",
  clientId: "1234567890.abcdef",
  clientSecret: "replace-with-your-secret",
  authorizationUrl: "https://slack.com/oauth/v2/authorize",
  tokenUrl: "https://slack.com/api/oauth.v2.access",
  scopes: ["channels:read", "chat:write"],
  scopeParameterName: "user_scope",
  addresses: ["https://mcp.slack.com/mcp"],
  newLabel: "New OAuth app",
  nameLabel: "Name",
  providerLabel: "Provider",
  clientIdLabel: "Client ID",
  secretLabel: "Client secret",
  addressesLabel: "Addresses",
  advancedLabel: "Advanced settings",
} as const satisfies DocsExample;

/** The Agent both self-hosting pages apply from `agent.yaml` and run, which the console's Library then lists. */
export const FIRST_AGENT = "my-first-agent";

/** The first Agent's instructions, line by line as both pages' `agent.yaml` prints them; the Library's row shows them under its name. */
export const FIRST_AGENT_INSTRUCTIONS = [
  "You are a helpful assistant. Answer questions clearly",
  "and concisely. When you don't know something, say so.",
] as const;

/** `docs/guides/self-hosting/docker-compose.mdx`: the first Agent, found in the Library after its run. */
export const COMPOSE_EXAMPLE = {
  page: "guides/self-hosting/docker-compose",
  agent: FIRST_AGENT,
  instructions: FIRST_AGENT_INSTRUCTIONS,
} as const satisfies DocsExample;

/** `docs/guides/self-hosting/kubernetes.mdx`: the same first Agent, so the two pages share its picture. */
export const KUBERNETES_EXAMPLE = {
  page: "guides/self-hosting/kubernetes",
  agent: FIRST_AGENT,
  instructions: FIRST_AGENT_INSTRUCTIONS,
} as const satisfies DocsExample;

/**
 * `docs/guides/self-hosting/all-in-one.mdx`: the first screen's button its
 * reader chooses to talk to the built-in assistant. The screen's heading is
 * the kit's own words, drawn by no fixture, so it is not a value here.
 */
export const ALL_IN_ONE_EXAMPLE = {
  page: "guides/self-hosting/all-in-one",
  justChatLabel: "Just chat with Stigmer",
} as const satisfies DocsExample;

/** `docs/guides/self-hosting/operations.mdx`: the help link its `.env` sets, which every console screen then shows. */
export const HELP_EXAMPLE = {
  page: "guides/self-hosting/operations",
  url: "https://support.example.com/stigmer",
  label: "Ask IT on Slack",
} as const satisfies DocsExample;

/**
 * `docs/guides/integrations/model-provider-keys.mdx`: the button its Add a
 * key steps press, which opens the Anthropic card's form and then saves the
 * key. The card's "Checked with Anthropic" is the kit's own words, drawn by
 * no fixture, so it is not a value here.
 */
export const MODEL_KEYS_EXAMPLE = {
  page: "guides/integrations/model-provider-keys",
  connectLabel: "Connect Anthropic",
} as const satisfies DocsExample;

/**
 * `docs/guides/integrations/connect-an-mcp-server.mdx`: the server it adds
 * by its address, the form's two buttons, and the server's row once it is
 * signed in, with the login key the probe gave it.
 */
export const MCP_SERVER_EXAMPLE = {
  page: "guides/integrations/connect-an-mcp-server",
  name: "linear",
  url: "https://mcp.linear.app/mcp",
  loginKey: "LINEAR_ACCESS_TOKEN",
  signedIn: "Signed in",
  addLabel: "Add MCP server",
  submitLabel: "Add",
} as const satisfies DocsExample;

/**
 * `docs/guides/integrations/oauth-for-tools.mdx`: the same server, so the
 * two pages share the picture of its row signed in and cannot drift apart.
 */
export const OAUTH_SIGN_IN_EXAMPLE = {
  page: "guides/integrations/oauth-for-tools",
  name: MCP_SERVER_EXAMPLE.name,
  url: MCP_SERVER_EXAMPLE.url,
  loginKey: MCP_SERVER_EXAMPLE.loginKey,
  signedIn: MCP_SERVER_EXAMPLE.signedIn,
  signInLabel: "Sign in",
} as const satisfies DocsExample;

/**
 * `docs/plugins/use-hooks.mdx`: hookify's hooks as Stigmer records them
 * (each command as its `hooks/hooks.json` writes it, with its timeout), the
 * events it leaves out, and the buttons that add the plugin to an Agent.
 */
export const HOOKS_EXAMPLE = {
  page: "plugins/use-hooks",
  plugin: "hookify",
  commands: ['python3 "${CLAUDE_PLUGIN_ROOT}/hooks/pretooluse.py"', 'python3 "${CLAUDE_PLUGIN_ROOT}/hooks/posttooluse.py"'],
  timeout: "timeout 10s",
  notRun: ["Stop", "UserPromptSubmit"],
  addToAgentLabel: "Add to an agent",
  addLabel: "Add",
} as const satisfies DocsExample;

/**
 * `docs/guides/evals/test-with-evals.mdx`: the Agent of the agents page,
 * its eval, the plugin whose cases it may run beside it, and the controls of
 * the two console forms the page pictures.
 */
export const EVALS_EXAMPLE = {
  page: "guides/evals/test-with-evals",
  agent: AGENT_EXAMPLE.name,
  plugin: AGENT_EXAMPLE.plugin,
  makeLabel: "Make a test case",
  passLabel: "What should a good answer do?",
  pass: "names each account more than 5% over budget",
  saveLabel: "Save the test",
  runNowLabel: "Run it now",
  downloadLabel: "Download as a folder",
  qualityTabLabel: "Quality",
  casesLabel: "Cases",
  runLabel: "Run evals",
  whoseLabel: "Whose cases run",
  ownCasesLabel: "This agent's cases",
  moreLabel: "More options",
} as const satisfies DocsExample;

/**
 * `docs/getting-started/embed-agent.mdx`: the embedding settings its first
 * step turns on, a control and a role its reader picks, and the save.
 */
export const EMBED_SIGN_IN_EXAMPLE = {
  page: "getting-started/embed-agent",
  embeddingLabel: "Embedding",
  createLabel: "Create accounts on sign-in",
  roleLabel: "Member",
  saveLabel: "Save changes",
} as const satisfies DocsExample;

/**
 * `docs/getting-started/one-organization-per-customer.mdx`: the agents
 * page's Agent, shared with every child organization from its visibility
 * chip.
 */
export const CHILD_ORGS_SHARE_EXAMPLE = {
  page: "getting-started/one-organization-per-customer",
  agent: AGENT_EXAMPLE.name,
  currentLabel: "Organization",
  manageLabel: "Manage access",
  generalLabel: "General access",
  levelLabel: "Child organizations",
} as const satisfies DocsExample;

/** Every page's example, for the site's check. */
export const DOCS_EXAMPLES: readonly DocsExample[] = [
  ROUTINE_EXAMPLE,
  ROUTINE_API_EXAMPLE,
  AGENT_EXAMPLE,
  SKILL_EXAMPLE,
  ENVIRONMENT_EXAMPLE,
  CHAT_LINK_EXAMPLE,
  EMBED_EXAMPLE,
  SLACK_EXAMPLE,
  META_APP_SETUP_EXAMPLE,
  WHATSAPP_EXAMPLE,
  SLACK_APP_EXAMPLE,
  PROACTIVE_EXAMPLE,
  TAKE_OVER_EXAMPLE,
  SERVICE_ACCOUNT_EXAMPLE,
  ACCESS_HISTORY_EXAMPLE,
  API_KEY_EXAMPLE,
  OAUTH_APP_EXAMPLE,
  COMPOSE_EXAMPLE,
  KUBERNETES_EXAMPLE,
  ALL_IN_ONE_EXAMPLE,
  HELP_EXAMPLE,
  MODEL_KEYS_EXAMPLE,
  MCP_SERVER_EXAMPLE,
  OAUTH_SIGN_IN_EXAMPLE,
  HOOKS_EXAMPLE,
  EVALS_EXAMPLE,
  EMBED_SIGN_IN_EXAMPLE,
  CHILD_ORGS_SHARE_EXAMPLE,
];
