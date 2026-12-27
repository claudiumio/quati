// Branded HTML pages for local OAuth callback servers.
//
// These are served by the loopback HTTP servers that finish an OAuth exchange
// (MCP, Codex/ChatGPT, xAI, Snowflake, DigitalOcean, ...). The functions return
// a fully self-contained HTML string with no external assets, so they work
// offline and drop into any transport (`res.end(...)`, Effect `response.end`,
// etc.).
//
// The visual language mirrors the Quati app: the design tokens are a curated
// subset of the OC-2 semantic tokens in `packages/ui/src/styles/theme.css`, and
// the wordmark is the one in `.github/assets`.
// Keep this file in sync with those sources when the brand changes.

export interface CallbackPageOptions {
  /** Friendly integration name shown as a subtitle, e.g. "xAI", "Snowflake", "MCP". */
  provider?: string
  /** Attempt to close the window shortly after success. Defaults to true. */
  autoClose?: boolean
}

export function success(options?: CallbackPageOptions) {
  const provider = options?.provider
  return renderDocument({
    title: "Authorization successful",
    body: renderCard({
      status: "success",
      headline: "Authorization successful",
      message: provider ? `Quati is now connected to ${escapeHtml(provider)}.` : "Quati is now authorized.",
      footnote: "You can close this window.",
    }),
    script: options?.autoClose === false ? undefined : AUTO_CLOSE_SCRIPT,
  })
}

export function error(detail: string, options?: CallbackPageOptions) {
  const provider = options?.provider
  return renderDocument({
    title: "Authorization failed",
    body: renderCard({
      status: "error",
      headline: "Authorization failed",
      message: provider
        ? `Quati couldn't finish connecting to ${escapeHtml(provider)}.`
        : "Quati couldn't complete authorization.",
      detail,
      footnote: "Close this window and try again from Quati.",
    }),
  })
}

export function cancelled(options?: CallbackPageOptions) {
  const provider = options?.provider
  return renderDocument({
    title: "Authorization cancelled",
    body: renderCard({
      status: "cancelled",
      headline: "Authorization cancelled",
      message: provider ? `You didn't connect Quati to ${escapeHtml(provider)}.` : "Quati wasn't connected.",
      footnote: "You can close this window.",
    }),
  })
}

export interface BootstrapOptions {
  /** Same-origin path the in-browser script POSTs the parsed callback to. */
  tokenPath: string
  provider?: string
}

// For flows where the credential arrives in the URL fragment (implicit grant),
// the browser must relay it back to the loopback server. This renders a pending
// page whose script reads the fragment, POSTs it to `tokenPath`, then resolves
// to the success or error state in place.
export function bootstrap(options: BootstrapOptions) {
  return renderDocument({
    title: "Finishing sign-in",
    body: renderCard({
      status: "pending",
      headline: "Finishing sign-in",
      message: options.provider
        ? `Completing your ${escapeHtml(options.provider)} authorization.`
        : "Completing authorization.",
      footnote: "You can close this window once sign-in finishes.",
    }),
    script: bootstrapScript(options),
  })
}

export * as OauthCallbackPage from "./page.js"

type Status = "pending" | "success" | "error" | "cancelled"

function renderCard(input: { status: Status; headline: string; message: string; detail?: string; footnote: string }) {
  const detail = input.detail?.trim()
  return `<main class="card" id="oc-card" data-status="${input.status}" role="status" aria-live="polite">
      <div class="brand">${WORDMARK}</div>
      <div class="status" aria-hidden="true">
        <span class="icon icon-pending">${ICON_SPINNER}</span>
        <span class="icon icon-success">${ICON_CHECK}</span>
        <span class="icon icon-error">${ICON_CROSS}</span>
        <span class="icon icon-cancelled">${ICON_DASH}</span>
      </div>
      <h1 class="headline" id="oc-headline">${escapeHtml(input.headline)}</h1>
      <p class="message" id="oc-message">${input.message}</p>
      <pre class="detail" id="oc-detail"${detail ? "" : " hidden"}>${detail ? escapeHtml(detail) : ""}</pre>
      <p class="footnote" id="oc-footnote">${escapeHtml(input.footnote)}</p>
    </main>`
}

function renderDocument(input: { title: string; body: string; script?: string }) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <title>${escapeHtml(input.title)} · Quati</title>
    <style>${STYLES}</style>
  </head>
  <body>
    ${input.body}${input.script ? `\n    <script>${input.script}</script>` : ""}
  </body>
</html>`
}

const AUTO_CLOSE_SCRIPT = `setTimeout(function(){try{window.close()}catch(e){}},2500)`

function bootstrapScript(options: BootstrapOptions) {
  return `var PROVIDER=${scriptString(options.provider ?? "")};
var TOKEN_URL=new URL(${scriptString(options.tokenPath)},window.location.origin).href;
(function(){
  var card=document.getElementById("oc-card"),headline=document.getElementById("oc-headline"),message=document.getElementById("oc-message"),detail=document.getElementById("oc-detail"),footnote=document.getElementById("oc-footnote");
  function fail(text){card.dataset.status="error";headline.textContent="Authorization failed";message.textContent=PROVIDER?("Quati couldn't finish connecting to "+PROVIDER+"."):"Quati couldn't complete authorization.";if(text){detail.textContent=text;detail.hidden=false}footnote.textContent="Close this window and try again from Quati."}
  function ok(){card.dataset.status="success";headline.textContent="Authorization successful";message.textContent=PROVIDER?("Quati is now connected to "+PROVIDER+"."):"Quati is now authorized.";detail.hidden=true;footnote.textContent="You can close this window.";setTimeout(function(){try{window.close()}catch(e){}},2500)}
  try{
    var hash=new URLSearchParams((window.location.hash||"").slice(1));
    var search=new URLSearchParams(window.location.search||"");
    var err=hash.get("error")||search.get("error");
    var errDescription=hash.get("error_description")||search.get("error_description");
    var body=err?{error:err,error_description:errDescription||""}:{access_token:hash.get("access_token")||"",expires_in:hash.get("expires_in")||"0",state:hash.get("state")||""};
    fetch(TOKEN_URL,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}).then(function(res){
      if(!res.ok)return res.text().catch(function(){return""}).then(function(t){throw new Error(t||("callback failed ("+res.status+")"))});
      if(err){fail(errDescription||err);return}
      ok();
    }).catch(function(e){fail(String(e&&e.message?e.message:e))});
  }catch(e){fail(String(e&&e.message?e.message:e))}
})()`
}

function scriptString(value: string) {
  return JSON.stringify(value).replaceAll("<", "\\u003c")
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

// Curated subset of OC-2 tokens (packages/ui/src/styles/theme.css). Default is
// light; dark applies via prefers-color-scheme. The [data-theme] selectors let a
// host force a scheme without changing the default.
const LIGHT_VARS = `
    --oc-bg: #f8f8f8;
    --oc-card: #fcfcfc;
    --oc-text-strong: #171717;
    --oc-text-base: #6f6f6f;
    --oc-text-weak: #8f8f8f;
    --oc-border-weak: #e5e5e5;
    --oc-icon-strong: #171717;
    --oc-icon-base: #8f8f8f;
    --oc-icon-weak: #dbdbdb;
    --oc-success: #2dba26;
    --oc-error: #ed4831;
    --oc-detail-bg: #fff8f6;
    --oc-detail-border: #fdc3b7;
    --oc-shadow: 0 16px 48px -6px rgba(0,0,0,.10), 0 6px 12px -2px rgba(0,0,0,.05), 0 1px 2px rgba(0,0,0,.06);`

const DARK_VARS = `
    --oc-bg: #101010;
    --oc-card: #161616;
    --oc-text-strong: rgba(255,255,255,.936);
    --oc-text-base: rgba(255,255,255,.618);
    --oc-text-weak: rgba(255,255,255,.422);
    --oc-border-weak: #282828;
    --oc-icon-strong: #ededed;
    --oc-icon-base: #7e7e7e;
    --oc-icon-weak: #343434;
    --oc-success: #12c905;
    --oc-error: #fc533a;
    --oc-detail-bg: #28110c;
    --oc-detail-border: #6a1206;
    --oc-shadow: 0 16px 48px -6px rgba(0,0,0,.55), 0 6px 12px -2px rgba(0,0,0,.35), 0 1px 2px rgba(0,0,0,.4);`

const STYLES = `
  :root { color-scheme: light dark;${LIGHT_VARS}
    --oc-font-sans: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    --oc-font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
  }
  @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {${DARK_VARS} } }
  :root[data-theme="dark"] {${DARK_VARS} }
  :root[data-theme="light"] {${LIGHT_VARS} }

  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; }
  body {
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 24px;
    background: var(--oc-bg);
    color: var(--oc-text-base);
    font-family: var(--oc-font-sans);
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
  }
  .card {
    width: min(100%, 28rem);
    padding: 2.25rem 2rem 1.75rem;
    background: var(--oc-card);
    border: 1px solid var(--oc-border-weak);
    border-radius: 14px;
    box-shadow: var(--oc-shadow);
    text-align: center;
  }
  .brand { display: flex; justify-content: center; margin-bottom: 1.75rem; }
  .brand svg { height: 19px; width: auto; }
  .status { display: flex; justify-content: center; margin-bottom: 1.125rem; }
  .icon { display: none; line-height: 0; }
  .icon svg { display: block; }
  .card[data-status="pending"] .icon-pending,
  .card[data-status="success"] .icon-success,
  .card[data-status="error"] .icon-error,
  .card[data-status="cancelled"] .icon-cancelled { display: block; }
  .icon-success { color: var(--oc-success); }
  .icon-error { color: var(--oc-error); }
  .icon-pending { color: var(--oc-text-weak); }
  .icon-cancelled { color: var(--oc-icon-base); }
  .headline { margin: 0; font-size: 1.1875rem; font-weight: 500; line-height: 1.3; letter-spacing: -0.012em; color: var(--oc-text-strong); }
  .message { margin: 0.5rem 0 0; font-size: 0.9375rem; color: var(--oc-text-base); }
  .detail {
    margin: 1.25rem 0 0;
    padding: 0.75rem 0.875rem;
    text-align: left;
    font-family: var(--oc-font-mono);
    font-size: 0.8125rem;
    line-height: 1.55;
    color: var(--oc-text-strong);
    background: var(--oc-detail-bg);
    border: 1px solid var(--oc-detail-border);
    border-radius: 8px;
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 9.5rem;
    overflow: auto;
  }
  .detail[hidden] { display: none; }
  .footnote { margin: 1.5rem 0 0; font-size: 0.8125rem; color: var(--oc-text-weak); }
  .spinner { animation: oc-spin 0.8s linear infinite; transform-origin: center; }
  @keyframes oc-spin { to { transform: rotate(360deg); } }
`

// A palavra-marca do Quati Code, a mesma de `.github/assets/quati-code-fundo-claro.svg`.
const WORDMARK = `<svg class="wordmark" xmlns="http://www.w3.org/2000/svg" viewBox="40 -45.41 2206.07 572.41" fill="none" aria-label="Quati Code" role="img">
        <path d="M40 220C40 131.63 111.63 60 200 60C288.37 60 360 131.63 360 220V380H280V358.59C256.47 372.21 229.14 380 200 380C111.63 380 40 308.37 40 220ZM120 220C120 264.18 155.82 300 200 300C244.18 300 280 264.18 280 220C280 175.82 244.18 140 200 140C155.82 140 120 175.82 120 220Z" fill="var(--oc-icon-strong)" />
        <path d="M280 397L360 397L360 437L280 437ZM280 454L360 454L360 486L280 486ZM280 503L360 503L360 527L280 527Z" fill="#6B45FF" />
        <path d="M540.53 384.05Q492.94 384.05 465.03 352.62Q437.13 321.19 437.13 265.37V63.27H512.33V246.57Q512.33 285.94 525.54 304.44Q538.76 322.95 565.79 322.95Q596.34 322.95 613.08 302.68Q629.83 282.41 629.83 243.64V63.27H705.03V377H636.29L634.53 290.64L643.93 293.57Q636.88 338.22 610.44 361.14Q584 384.05 540.53 384.05ZM878.93 384.05Q829.58 384.05 799.61 361.43Q769.65 338.81 769.65 298.27Q769.65 257.74 794.91 234.82Q820.18 211.91 871.88 201.92L975.86 181.36Q975.86 147.87 960.59 131.13Q945.31 114.39 915.35 114.39Q888.33 114.39 872.76 127.02Q857.19 139.65 851.31 163.15L774.94 159.62Q784.34 109.69 820.76 82.96Q857.19 56.22 915.35 56.22Q982.33 56.22 1016.69 90.01Q1051.06 123.79 1051.06 186.65V300.62Q1051.06 312.96 1055.47 317.66Q1059.88 322.36 1068.69 322.36H1078.68V377Q1075.15 378.18 1067.22 378.76Q1059.29 379.35 1051.06 379.35Q1031.68 379.35 1016.4 373.18Q1001.13 367.01 992.9 351.44Q984.68 335.87 984.68 308.85L991.14 313.55Q986.44 334.11 970.87 350.27Q955.3 366.42 931.8 375.24Q908.3 384.05 878.93 384.05ZM894.2 329.41Q919.46 329.41 937.68 319.42Q955.89 309.44 965.88 291.81Q975.86 274.19 975.86 250.1V232.47L894.79 248.92Q869.53 254.21 858.66 264.49Q847.79 274.77 847.79 291.22Q847.79 309.44 859.83 319.42Q871.88 329.41 894.2 329.41ZM1254.34 377Q1207.34 377 1185.31 355.26Q1163.28 333.52 1163.28 287.11V-10.16H1238.48V280.06Q1238.48 301.8 1247.88 310.32Q1257.28 318.84 1277.25 318.84H1321.31V377ZM1113.93 121.44V63.27H1321.31V121.44ZM1379.48 377V63.27H1454.68V377ZM1378.3 21.56V-45.41H1456.44V21.56Z" fill="var(--oc-icon-strong)" />
        <path d="M1574.49 383.97Q1550.01 383.97 1531.32 372.56Q1512.62 361.14 1502.53 340.47Q1492.44 319.79 1492.44 292Q1492.44 264.21 1502.53 243.7Q1512.62 223.19 1531.32 211.61Q1550.01 200.03 1574.49 200.03Q1594.67 200.03 1610.55 207.47Q1626.43 214.92 1636.68 229.14Q1646.94 243.37 1650.25 263.22L1616.17 265.53Q1612.2 248.66 1601.28 239.73Q1590.37 230.8 1574.82 230.8Q1552.65 230.8 1539.92 247.17Q1527.18 263.55 1527.18 292Q1527.18 320.45 1539.92 336.83Q1552.65 353.2 1574.82 353.2Q1590.7 353.2 1602.11 343.77Q1613.53 334.35 1617.16 315.82L1651.24 317.8Q1647.93 337.98 1637.35 352.71Q1626.76 367.43 1610.71 375.7Q1594.67 383.97 1574.49 383.97ZM1769.01 383.97Q1744.53 383.97 1726.17 372.72Q1707.81 361.47 1697.72 340.63Q1687.63 319.79 1687.63 292Q1687.63 263.88 1697.72 243.2Q1707.81 222.53 1726.17 211.28Q1744.53 200.03 1769.01 200.03Q1793.5 200.03 1811.86 211.28Q1830.22 222.53 1840.31 243.2Q1850.4 263.88 1850.4 292Q1850.4 319.79 1840.31 340.63Q1830.22 361.47 1811.86 372.72Q1793.5 383.97 1769.01 383.97ZM1769.01 353.2Q1791.18 353.2 1803.25 336.99Q1815.33 320.78 1815.33 292Q1815.33 263.22 1803.25 247.01Q1791.18 230.8 1769.01 230.8Q1746.85 230.8 1734.77 247.01Q1722.7 263.22 1722.7 292Q1722.7 320.78 1734.77 336.99Q1746.85 353.2 1769.01 353.2ZM1953.62 383.97Q1931.12 383.97 1914.58 372.89Q1898.04 361.8 1889.1 341.13Q1880.17 320.45 1880.17 292Q1880.17 263.55 1889.1 242.87Q1898.04 222.2 1914.58 211.11Q1931.12 200.03 1953.62 200.03Q1968.17 200.03 1979.75 205.32Q1991.33 210.62 1998.94 218.89Q2006.55 227.16 2009.53 236.75L2006.22 243.7V145.11H2039.63V380H2008.53L2006.88 337.98L2011.18 343.61Q2007.54 355.52 1999.44 364.78Q1991.33 374.05 1979.75 379.01Q1968.17 383.97 1953.62 383.97ZM1959.24 353.2Q1973.8 353.2 1984.22 345.76Q1994.64 338.32 2000.43 324.59Q2006.22 310.86 2006.22 292Q2006.22 272.48 2000.43 258.92Q1994.64 245.35 1984.05 238.08Q1973.47 230.8 1958.58 230.8Q1938.4 230.8 1926.82 247.01Q1915.24 263.22 1915.24 292Q1915.24 320.45 1926.82 336.83Q1938.4 353.2 1959.24 353.2ZM2167.66 383.97Q2142.85 383.97 2124.49 372.72Q2106.13 361.47 2096.04 340.63Q2085.95 319.79 2085.95 292Q2085.95 264.21 2096.04 243.7Q2106.13 223.19 2124.16 211.61Q2142.19 200.03 2166.67 200.03Q2189.83 200.03 2207.86 211.11Q2225.89 222.2 2235.98 242.87Q2246.07 263.55 2246.07 292.66V301.92H2120.68Q2122.34 327.07 2134.74 340.14Q2147.15 353.2 2167.99 353.2Q2183.54 353.2 2193.8 345.76Q2204.05 338.32 2208.02 326.41L2242.76 328.72Q2235.15 353.86 2215.63 368.92Q2196.11 383.97 2167.66 383.97ZM2121.01 275.13H2209.68Q2208.02 252.63 2196.11 241.71Q2184.2 230.8 2166.34 230.8Q2147.81 230.8 2136.07 242.05Q2124.32 253.29 2121.01 275.13Z" fill="var(--oc-icon-strong)" />
      </svg>`

const ICON_CHECK = `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="m8.5 12.5 2.4 2.4 4.6-5.4" /></svg>`

const ICON_CROSS = `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6m0-6-6 6" /></svg>`

const ICON_DASH = `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9" /><path d="M8.5 12h7" /></svg>`

const ICON_SPINNER = `<svg class="spinner" viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9" opacity="0.2" /><path d="M21 12a9 9 0 0 0-9-9" /></svg>`
