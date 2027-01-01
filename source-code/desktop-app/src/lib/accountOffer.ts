import { ROUND } from "./picks";

/* Whether the installed app offers the hproxy.com account: Sign in (the bar over the pages, Help's, Settings') and
   Help's chat behind it. Off until the account's sign-in is switched on at hproxy.com and a sign-in from the app has
   gone through there; till then Help's chat is open to everyone, as before the account, and the app's own half opens it
   so (src-tauri/src/support.rs, chat_open's `anyone`). One letter of code turns it on, with a release. A module of its
   own: the account (lib/account.ts) and the chat (lib/supportChat.ts) both read it, and the account reads the chat. */
const ACCOUNT_SHIPPED = false;

/** The account is offered: in the installed app once ACCOUNT_SHIPPED, in the design round's preview always. */
export const ACCOUNT_LIVE: boolean = ROUND || ACCOUNT_SHIPPED;
