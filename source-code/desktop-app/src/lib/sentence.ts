/** The first sentence of a text, its stop included; the whole text when it has only one. A stop inside an address or
    a number ("127.0.0.1:8080") ends nothing: a sentence ends where white space or the text's own end follows. */
export function firstSentence(text: string): string {
  const cut = text.match(/^[\s\S]*?[.!?](?=\s|$)/);
  return (cut ? cut[0] : text).replace(/\s+/g, " ").trim();
}
