/* What an empty box for proxies says, the same on the Checker and on Add your proxies: paste here, nothing to set
   up, three ways a line may look. It stands where the first line will, and gives way to it. Documentation addresses
   only. Styles: styles/pages.css, "An empty box". */

export default function PasteHint({ file = false }: { file?: boolean }) {
  return (
    <div className="ux-pastehint" aria-hidden="true">
      <b>Paste your proxies here</b>
      <span>We detect them automatically, in any format{file ? ". Or drop a file." : "."}</span>
      <code>
        198.51.100.7:8080
        <br />
        user:pass@203.0.113.24:3128
        <br />
        socks5://192.0.2.44:1080
      </code>
    </div>
  );
}
