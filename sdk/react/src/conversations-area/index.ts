// Conversations area — the console's parts for the area that holds your
// sessions ("Yours") beside your customers' conversations ("From channels"):
// your sessions as one list, the head of the area's left column over both
// lists, and the rule that picks which list an address opens with.
//
// Console-only (`@stigmer/react-sdk/console`): the web console and the
// desktop app compose these around their own routing and their own open
// item, and the sidebar's Recents draws the same list while it lasts.

export { SessionList } from "./SessionList.js";
export type { SessionListProps, SessionListActivity } from "./SessionList.js";
export {
  ConversationsColumnHead,
  conversationsListForAddress,
  useConversationsListChoice,
} from "./ConversationsColumnHead.js";
export type {
  ConversationsColumnHeadProps,
  ConversationsList,
  ConversationsListChoiceCount,
} from "./ConversationsColumnHead.js";
