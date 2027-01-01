import { ROUND } from "./picks";

/* Whether the installed app offers the hproxy.com account: Sign in (the bar over the pages, Help's, Settings') and
   Help's chat behind it. On since 0.5.5 (2027-01-01): hproxy.com's sign-in doors are switched on, and the version goes
   to everyone only after a sign-in from the installed app has gone through there. Off, Help's chat is open to everyone,
   as before the account, and the app's own half opens it so (src-tauri/src/support.rs, chat_open's `anyone`). A module
   of its own: the account (lib/account.ts) and the chat (lib/supportChat.ts) both read it, and the account reads the
   chat. */
const ACCOUNT_SHIPPED = true;

/** The account is offered: in the installed app once ACCOUNT_SHIPPED, in the design round's preview always. */
export const ACCOUNT_LIVE: boolean = ROUND || ACCOUNT_SHIPPED;
