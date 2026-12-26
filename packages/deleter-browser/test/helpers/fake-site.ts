// Local pages that imitate the x.com structure the X script's selectors expect (ported from the prototype's
// tests). Nothing here is, or talks to, the real x.com.
import { createServer, type Server } from "node:http";

interface PostOptions {
  /** The user's own quote post of this post, rendered BEFORE it (its time link is the quote's own permalink). */
  quote?: string | undefined;
  /** Permalinks use this author instead of the account's. */
  author?: string | undefined;
  /** The post's article appears twice. */
  twice?: boolean;
  extra?: string;
}

const article = (author: string, id: string, text: string, caret: string, quoted = ""): string => `<article data-testid="tweet" data-id="${id}">
  <a href="/${author}">Erase Test</a> <a href="/${author}/status/${id}"><time>Jan 15</time></a>
  <div dir="auto">${text}</div>
  ${quoted}
  ${caret}
</article>`;

const POST_PAGE = (handle: string, id: string, text: string, caret: string, o: PostOptions = {}): string => {
  const author = o.author ?? handle;
  const quoted = o.quote
    ? article(handle, o.quote, `quoting: ${text}`, caret, `<div role="link"><a href="/${handle}/status/${id}"><time>Jan 1</time></a> quoted</div>`)
    : "";
  const main = article(author, id, text, caret);
  return `<!doctype html><html><body><main><div data-testid="primaryColumn">
${quoted}
${main}
${o.twice ? main : ""}
<div id="menu" role="menu" hidden>
  <div role="menuitem">Pin to your profile</div><div role="menuitem">Delete</div>
</div>
<div id="sheet" hidden><button data-testid="confirmationSheetConfirm">Delete</button></div>
</div></main>
${o.extra ?? ""}
<script>
let current = null;
for (const art of document.querySelectorAll('article')) {
  const caret = art.querySelector('[data-testid="caret"]');
  if (caret) caret.onclick = () => { current = art; document.getElementById('menu').hidden = false; };
}
document.querySelectorAll('[role="menuitem"]')[1].onclick = () => document.getElementById('sheet').hidden = false;
document.querySelector('[data-testid="confirmationSheetConfirm"]').onclick = async () => {
  const id = current.dataset.id;
  await fetch('/api/delete/' + id, {method: 'POST'});
  document.querySelectorAll('article[data-id="' + id + '"]').forEach((a) => a.remove());
};
</script></body></html>`;
};

const SOURCE_PAGE = (id: string, button: string): string => `<!doctype html><html><body><main><div data-testid="primaryColumn">
<article data-testid="tweet">
  <a href="/someone">Someone</a> <a href="/someone/status/${id}"><time>Mar 3</time></a>
  <div dir="auto">نص عربي and some English</div>
  <button data-testid="${button}">Repost</button>
</article>
<div id="menu" role="menu" hidden><div role="menuitem" data-testid="unretweetConfirm">Undo repost</div></div>
</div></main>
<script>
const button = document.querySelector('[data-testid="unretweet"]');
if (button) button.onclick = () => document.getElementById('menu').hidden = false;
document.querySelector('[data-testid="unretweetConfirm"]').onclick = async () => {
  await fetch('/api/unretweet/${id}', {method: 'POST'});
  document.getElementById('menu').hidden = true;
  button.setAttribute('data-testid', 'retweet');
};
</script></body></html>`;

const GONE_PAGE = `<!doctype html><html><body><main><div data-testid="primaryColumn">
<div data-testid="error-detail">Hmm...this page doesn’t exist. Try searching for something else.</div>
</div></main></body></html>`;

const HOME_PAGE = (handle: string): string => `<!doctype html><html><body><nav>
<a data-testid="AppTabBar_Profile_Link" href="/${handle}">Profile</a></nav>
<main><div data-testid="primaryColumn"></div></main></body></html>`;

// The login page leaves for /home by itself once the "user" has signed in (the test flips `signedOut`).
const LOGIN_PAGE = `<!doctype html><html><body><h1>Sign in to X</h1>
<input autocomplete="username" name="text">
<script>setInterval(async () => { const r = await fetch('/api/session'); if ((await r.json()).signedIn) location.href = '/home'; }, 300);</script>
</body></html>`;

const NOTICE_PAGE = (notice: string): string => `<!doctype html><html><body><main><div data-testid="primaryColumn">
<div>${notice}</div></div></main></body></html>`;

export class FakeSite {
  handle = "erase_test";
  deleted = new Set<string>();
  /** repost id -> reposted post id */
  sources = new Map<string, string>([["901", "555"], ["902", "556"]]);
  unreposted = new Set<string>();
  signedOut = false;
  noCaret = new Set<string>();
  ignoresDelete = new Set<string>();
  notices = new Map<string, string>();
  challenged = new Set<string>();
  limited = new Set<string>();
  offsite = new Map<string, string>();
  /** post id -> a page whose script navigates to another host */
  offsiteScript = new Map<string, string>();
  /** post id -> id of the user's own quote post of it, shown first on that post's page */
  quotes = new Map<string, string>();
  foreignAuthor = new Set<string>();
  duplicated = new Set<string>();
  /** post id -> url the page opens in a new window (a popup) */
  popups = new Map<string, string>();
  /** post id -> url the page loads in an iframe */
  frames = new Map<string, string>();
  postText = "Shipping a CLI today 🚀 Rate limit exceeded? slow down, unusual activity — يا سلام";
  visits: string[] = [];
  url = "";
  private server: Server | undefined;

  page(method: string, path: string): [number, Record<string, string>, string] {
    if (method === "POST") {
      let m = /^\/api\/delete\/(\d+)$/.exec(path);
      if (m?.[1] && !this.ignoresDelete.has(m[1])) this.deleted.add(m[1]);
      m = /^\/api\/unretweet\/(\d+)$/.exec(path);
      if (m?.[1]) this.unreposted.add(m[1]);
      return [200, {}, "{}"];
    }
    if (path === "/api/session") return [200, { "content-type": "application/json" }, JSON.stringify({ signedIn: !this.signedOut })];
    this.visits.push(path);
    if (this.signedOut && path !== "/i/flow/login") return [302, { location: "/i/flow/login" }, ""];
    if (path === "/i/flow/login") return [200, {}, LOGIN_PAGE];
    if (path === "/home") return [200, {}, HOME_PAGE(this.handle)];
    if (path === "/account/access") return [200, {}, NOTICE_PAGE("Verify it’s you to continue.")];
    let m = /^\/someone\/status\/(\d+)$/.exec(path);
    if (m?.[1]) return [200, {}, SOURCE_PAGE(m[1], this.unreposted.has(m[1]) ? "retweet" : "unretweet")];
    m = new RegExp(`^/${this.handle}/status/(\\d+)$`).exec(path);
    if (!m?.[1]) return [404, {}, GONE_PAGE];
    const id = m[1];
    if (this.limited.has(id)) return [429, {}, NOTICE_PAGE("Rate limit exceeded")];
    if (this.challenged.has(id)) return [302, { location: "/account/access" }, ""];
    const off = this.offsite.get(id);
    if (off) return [302, { location: off }, ""];
    const jump = this.offsiteScript.get(id);
    if (jump) return [200, {}, `<!doctype html><html><body><main><p>hello</p></main><script>location.href = ${JSON.stringify(jump)}</script></body></html>`];
    const notice = this.notices.get(id);
    if (notice) return [200, {}, NOTICE_PAGE(notice)];
    const source = this.sources.get(id);
    if (source) {
      return [302, { location: `/someone/status/${source}` }, ""];
    }
    if (this.deleted.has(id)) return [200, {}, GONE_PAGE];
    const caret = this.noCaret.has(id) ? "" : '<button data-testid="caret" aria-label="More">⋯</button>';
    const popup = this.popups.get(id);
    const frame = this.frames.get(id);
    const extra = (popup ? `<script>window.open(${JSON.stringify(popup)}, "_blank")</script>` : "") + (frame ? `<iframe src=${JSON.stringify(frame)}></iframe>` : "");
    const quoteId = this.quotes.get(id);
    return [200, {}, POST_PAGE(this.handle, id, this.postText, caret, { quote: this.deleted.has(quoteId ?? "") ? undefined : quoteId, author: this.foreignAuthor.has(id) ? "someone_else" : undefined, twice: this.duplicated.has(id), extra })];
  }

  async start(): Promise<string> {
    this.server = createServer((req, res) => {
      const [status, headers, body] = this.page(req.method ?? "GET", (req.url ?? "/").split("?")[0] ?? "/");
      res.writeHead(status, { "content-type": "text/html; charset=utf-8", ...headers });
      res.end(body);
    });
    await new Promise<void>((r) => this.server?.listen(0, "127.0.0.1", r));
    const addr = this.server?.address();
    if (!addr || typeof addr === "string") throw new Error("no port");
    this.url = `http://127.0.0.1:${addr.port}`;
    return this.url;
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()));
  }
}
