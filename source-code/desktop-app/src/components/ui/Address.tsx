import { hostAndPort } from "../../lib/connect";

/** A name that has to fit in a narrow place. Of an address on a named host the port always shows and the host gives way
    before it ("gate.exam…:10003"): on one gateway the port is all that tells a thousand proxies apart. Anything else,
    a given name or an IP address, is drawn as it is, and its box cuts it at the end. */
export function Address({ text }: { text: string }) {
  const at = hostAndPort(text);
  if (!at) return <>{text}</>;
  return (
    <span className="ux-address">
      <span>{at[0]}</span>
      <span>{at[1]}</span>
    </span>
  );
}
