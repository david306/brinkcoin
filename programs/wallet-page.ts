// The window of the wallet program: one page served by the program to the browser on the same
// computer. It holds no key: every action goes to the program, which signs with the wallet on disk.
export const WALLET_PAGE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Brinkcoin Wallet</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect x='5' y='5' width='12' height='12' fill='none' stroke='%23c5f03c' stroke-width='3'/%3E%3Crect x='15' y='15' width='12' height='12' fill='%23c5f03c'/%3E%3C/svg%3E">
<style>
:root{--bg:#16170f;--card:#1f2117;--line:#3a3d2c;--text:#f1f0e4;--dim:#aeb09b;--lime:#c5f03c;--ink:#1c2206;--red:#f0705e;--mono:ui-monospace,"Cascadia Mono","Consolas","DejaVu Sans Mono",monospace}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,"Segoe UI",sans-serif}
button,input,select,textarea{font:inherit;color:inherit}
.shell{display:grid;grid-template-columns:220px minmax(0,1fr);min-height:100vh}
aside{border-right:1px solid var(--line);padding:20px 12px;display:flex;flex-direction:column;gap:4px}
.brand{display:flex;align-items:center;gap:10px;padding:0 8px 16px;font-weight:700;letter-spacing:.08em;text-transform:uppercase}
.brand svg{width:26px;height:26px}
nav button{display:block;width:100%;text-align:left;background:none;border:0;border-left:3px solid transparent;padding:9px 12px;color:var(--dim);cursor:pointer}
nav button:hover{color:var(--text)}
nav button[aria-current=page]{border-left-color:var(--lime);color:var(--text);background:var(--card)}
.status{margin-top:auto;padding:12px 8px 0;font-size:12px;color:var(--dim)}
.dot{display:inline-block;width:8px;height:8px;background:var(--red);margin-right:6px}
.dot.ok{background:var(--lime)}
main{padding:28px;max-width:900px;width:100%}
h1{font-size:26px;margin:0 0 4px}
h2{font-size:13px;letter-spacing:.1em;text-transform:uppercase;color:var(--dim);margin:0 0 12px;font-weight:600}
.lead{color:var(--dim);margin:0 0 20px}
.card{background:var(--card);border:1px solid var(--line);padding:18px;margin-bottom:16px}
.card.top{border-top:4px solid var(--lime)}
.big{font:500 44px/1.1 var(--mono);color:var(--lime);overflow-wrap:anywhere}
.mono{font-family:var(--mono)}
.dim{color:var(--dim)}
.small{font-size:13px}
.row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;align-items:center}
.grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1px;background:var(--line);border:1px solid var(--line)}
.grid3>div{background:var(--card);padding:12px;min-width:0}
.grid3 b{display:block;font:500 18px var(--mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
label{display:block;font-size:13px;color:var(--dim);margin:12px 0 4px}
input,select,textarea{width:100%;background:var(--bg);border:1px solid var(--line);padding:9px 10px;outline-offset:2px}
input:focus-visible,select:focus-visible,textarea:focus-visible,button:focus-visible{outline:2px solid var(--lime)}
.btn{background:var(--lime);color:var(--ink);border:0;padding:10px 16px;font-weight:600;cursor:pointer}
.btn:disabled{opacity:.5;cursor:default}
.btn.ghost{background:none;color:var(--text);border:1px solid var(--line)}
.btn.sm{padding:5px 10px;font-size:13px}
.actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.msg{margin-top:12px;padding:10px 12px;border-left:4px solid var(--lime);background:var(--bg);overflow-wrap:anywhere}
.msg.bad{border-left-color:var(--red)}
ul.list{list-style:none;margin:0;padding:0}
ul.list li{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:12px;align-items:center;border-top:1px solid var(--line);padding:9px 0}
ul.list li:first-child{border-top:0}
.amt{font-family:var(--mono);white-space:nowrap}
.in{color:var(--lime)}
.cut{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
span.bad{color:var(--red)}
.tag{font:12px var(--mono);border:1px solid var(--line);padding:1px 6px;color:var(--dim)}
.chat{display:flex;flex-direction:column;gap:10px;max-height:46vh;overflow:auto;margin-bottom:12px}
.bubble{padding:10px 12px;border:1px solid var(--line);white-space:pre-wrap;overflow-wrap:anywhere}
.bubble.me{align-self:flex-end;background:var(--bg);max-width:85%}
.bubble.ai{border-left:4px solid var(--lime);max-width:95%}
.card.top{background:radial-gradient(ellipse at top right,rgba(197,240,60,.09),transparent 60%),var(--card)}
.balance{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,300px);gap:18px;align-items:end}
.spark{width:100%;height:70px;display:block}
.spark path.line{fill:none;stroke:var(--lime);stroke-width:2;vector-effect:non-scaling-stroke}
.spark path.area{fill:rgba(197,240,60,.12)}
.timer{margin:16px 0;border:1px solid var(--line);background:var(--card);padding:12px 14px}
.timer .bar{height:6px;background:var(--bg);margin-top:8px}
.timer .bar i{display:block;height:100%;width:0;background:var(--lime);transition:width 1s linear}
.timer.late .bar i{background:#f0b23c}
.grid4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1px;background:var(--line);border:1px solid var(--line);margin-bottom:16px}
.grid4>div{background:var(--card);padding:12px;min-width:0}
.grid4 b{display:block;font:500 18px var(--mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.filters{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px}
.filters input{flex:1 1 180px;width:auto}
.btn.sm[aria-pressed=true]{background:var(--lime);color:var(--ink);border-color:var(--lime)}
.toast{position:fixed;right:20px;bottom:20px;max-width:340px;background:var(--lime);color:var(--ink);padding:14px 18px;font-weight:600;box-shadow:0 10px 40px rgba(0,0,0,.5);animation:rise .35s ease-out}
.copyrow{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;align-items:center}
@keyframes rise{from{transform:translateY(20px);opacity:0}}
@keyframes glow{from{text-shadow:0 0 28px rgba(197,240,60,.9)}to{text-shadow:none}}
.big.up{animation:glow 1.6s ease-out}
@media (prefers-reduced-motion:reduce){.toast,.big.up{animation:none}.timer .bar i{transition:none}}
[hidden]{display:none!important}
@media (max-width:720px){.shell{grid-template-columns:1fr}aside{border-right:0;border-bottom:1px solid var(--line)}nav{display:flex;flex-wrap:wrap}nav button{width:auto;border-left:0;border-bottom:3px solid transparent}nav button[aria-current=page]{border-bottom-color:var(--lime)}.status{margin-top:8px}.grid3,.grid4,.balance{grid-template-columns:1fr}main{padding:18px}.big{font-size:34px}}
</style>
</head>
<body>
<div class="shell">
<aside>
  <div class="brand"><svg viewBox="0 0 32 32" aria-hidden="true"><rect x="5" y="5" width="12" height="12" fill="none" stroke="#c5f03c" stroke-width="3"/><rect x="15" y="15" width="12" height="12" fill="#c5f03c"/></svg>Wallet</div>
  <nav aria-label="Wallet sections">
    <button data-tab="home">Overview</button>
    <button data-tab="send">Send</button>
    <button data-tab="receive">Receive</button>
    <button data-tab="activity">Activity</button>
    <button data-tab="contacts">Contacts</button>
    <button data-tab="ai">Brink AI</button>
    <button data-tab="node">Node</button>
    <button data-tab="wallets">Wallets and backup</button>
  </nav>
  <div class="status" role="status"><span class="dot" id="dot"></span><span id="sync">Starting…</span></div>
</aside>
<main>
  <div class="msg bad" id="down" hidden>The wallet program is not answering. Check that its window is still open, then reload this page.</div>

  <section id="home">
    <h1>Overview</h1>
    <p class="lead">Wallet <b id="h-name"></b></p>
    <div class="card top">
      <h2>Balance</h2>
      <div class="balance">
        <div><div class="big" id="h-big"><span id="h-balance">…</span> BRK</div>
        <p class="dim small" id="h-spendable"></p></div>
        <div id="h-chart" hidden><svg class="spark" viewBox="0 0 300 70" preserveAspectRatio="none" role="img" aria-label="Balance over the latest activity"><path class="area" id="h-area"/><path class="line" id="h-line"/></svg><p class="dim small" style="margin:4px 0 0">Balance over your latest activity</p></div>
      </div>
      <div class="actions"><button class="btn" data-go="send">Send</button><button class="btn ghost" data-go="receive">Receive</button></div>
    </div>
    <div class="msg" id="h-news" hidden></div>
    <div class="timer" id="h-timer"><div class="row"><span>Next block <span class="dim small" id="h-next"></span></span><b class="mono" id="h-elapsed">…</b></div><div class="bar"><i id="h-bar"></i></div></div>
    <div class="grid4">
      <div><span class="dim small">Mined by this wallet</span><b id="t-mined">…</b></div>
      <div><span class="dim small">Blocks found</span><b id="t-blocks">…</b></div>
      <div><span class="dim small">Received</span><b id="t-received">…</b></div>
      <div><span class="dim small">Sent, fees included</span><b id="t-sent">…</b></div>
    </div>
    <div class="grid3" style="margin:16px 0">
      <div><span class="dim small">Block on this computer</span><b id="h-height">…</b></div>
      <div><span class="dim small">Network speed</span><b id="h-rate">…</b></div>
      <div><span class="dim small">Next block pays</span><b id="h-reward">…</b></div>
    </div>
    <div class="card">
      <h2>Latest activity</h2>
      <ul class="list" id="h-latest"></ul>
    </div>
  </section>

  <section id="node" hidden>
    <h1>Node</h1>
    <p class="lead">While this wallet is open, it is also a Brinkcoin node: it checks every block itself, keeps the whole blockchain on this computer and hands it to other Brinkcoin programs. If the Brinkcoin site cannot be reached, it carries on by itself and hands over what it kept once the site is back.</p>
    <div class="card top">
      <h2>Status</h2>
      <p id="n-status">…</p>
      <div class="grid3" style="margin-top:12px">
        <div><span class="dim small">Blocks verified here</span><b id="n-height">…</b></div>
        <div><span class="dim small">Requests answered</span><b id="n-answered">…</b></div>
        <div><span class="dim small">Blocks added by this node</span><b id="n-kept">…</b></div>
      </div>
      <p style="margin-top:14px"><button class="btn" id="n-test" type="button">Test my node</button></p>
      <ul class="list" id="n-checks" hidden></ul>
    </div>
    <div class="card">
      <h2>Nodes this one compares with</h2>
      <p class="dim small">Your node keeps the chain that holds the most mining work, whoever sends it. Add the address of another open Brinkcoin wallet to exchange blocks with it directly.</p>
      <ul class="list" id="n-peers"></ul>
      <form id="n-form" class="copyrow" style="margin-top:12px">
        <input id="n-peer" placeholder="http://192.168.1.20:8333" required style="flex:1;min-width:0">
        <button class="btn sm">Add node</button>
      </form>
      <div class="msg" id="n-msg" hidden></div>
    </div>
    <div class="card" id="n-how">
      <h2>Addresses of this node</h2>
      <p class="dim small">For programs on this computer</p>
      <div class="copyrow"><p class="mono" id="n-local" style="overflow-wrap:anywhere;margin:0"></p><button class="btn ghost sm" data-copy="n-local">Copy</button></div>
      <p class="dim small" style="margin-top:10px">For other computers on the same network</p>
      <div class="copyrow"><p class="mono" id="n-lan" style="overflow-wrap:anywhere;margin:0"></p><button class="btn ghost sm" data-copy="n-lan">Copy</button></div>
      <p class="dim small" style="margin-top:10px">Add <span class="mono">--node</span> and one of these addresses when starting a miner or another wallet to make it use this node. New blocks and transfers sent to this node are checked here, then passed on to the other nodes.</p>
    </div>
  </section>

  <section id="send" hidden>
    <h1>Send BRK</h1>
    <p class="lead">A transfer costs <span class="f-fee"></span> BRK on top of the amount; it goes to the miner of the block. It is confirmed in the next block, about a minute later.</p>
    <form class="card" id="s-form">
      <label for="s-contact">Contact</label>
      <select id="s-contact"><option value="">Choose a contact, or type an address below</option></select>
      <label for="s-to">Address of the recipient (it starts with BRK)</label>
      <input id="s-to" class="mono" autocomplete="off" spellcheck="false" required>
      <label for="s-amount">Amount in BRK (whole coins)</label>
      <div class="row"><input id="s-amount" inputmode="numeric" autocomplete="off" required><button type="button" class="btn ghost" id="s-all">Everything</button></div>
      <p class="dim small" id="s-can"></p>
      <div class="actions"><button class="btn" id="s-review">Review</button></div>
    </form>
    <div class="card top" id="s-confirm" hidden>
      <h2>Check before sending</h2>
      <p>Send <b class="mono" id="c-amount"></b> BRK to <b id="c-to" style="overflow-wrap:anywhere"></b></p>
      <p class="dim" id="c-fee"></p>
      <div class="actions"><button class="btn" id="c-yes">Send now</button><button class="btn ghost" id="c-no">Cancel</button></div>
    </div>
    <div class="msg" id="s-msg" hidden></div>
  </section>

  <section id="receive" hidden>
    <h1>Receive BRK</h1>
    <p class="lead">Give this address to whoever sends you coins. They arrive in the next block.</p>
    <div class="card top">
      <h2>Your address</h2>
      <p class="mono" style="font-size:18px;overflow-wrap:anywhere" id="r-address"></p>
      <div class="actions"><button class="btn" id="r-copy">Copy the address</button></div>
    </div>
  </section>

  <section id="activity" hidden>
    <h1>Activity</h1>
    <p class="lead">Every coin this wallet received or sent, newest first.</p>
    <div class="card"><div class="filters" role="group" aria-label="Filter the activity"><button class="btn ghost sm" data-filter="all" aria-pressed="true">All</button><button class="btn ghost sm" data-filter="mined" aria-pressed="false">Mined</button><button class="btn ghost sm" data-filter="in" aria-pressed="false">Received</button><button class="btn ghost sm" data-filter="out" aria-pressed="false">Sent</button><input id="a-search" type="search" placeholder="Search a name, an address or a block" aria-label="Search the activity"></div><ul class="list" id="a-list"></ul><p class="dim small" id="a-more"></p></div>
    <div class="actions"><button class="btn ghost" id="a-export">Export to a file (opens in Excel)</button></div>
    <div class="msg" id="a-msg" hidden></div>
  </section>

  <section id="contacts" hidden>
    <h1>Contacts</h1>
    <p class="lead">Save an address under a name, then pick it when you send.</p>
    <div class="card"><ul class="list" id="k-list"></ul></div>
    <form class="card" id="k-form">
      <h2>Add a contact</h2>
      <label for="k-name">Name</label><input id="k-name" maxlength="40" required>
      <label for="k-address">Address</label><input id="k-address" class="mono" spellcheck="false" required>
      <div class="actions"><button class="btn">Save the contact</button></div>
    </form>
    <div class="msg" id="k-msg" hidden></div>
  </section>

  <section id="ai" hidden>
    <h1>Brink AI</h1>
    <p class="lead">An assistant paid in BRK from your AI credit. Adding credit from here is free.</p>
    <div class="card">
      <div class="row"><div><h2>AI credit</h2><span class="mono" style="font-size:22px"><span id="i-credit">…</span> BRK</span></div>
      <form id="i-top" style="display:flex;gap:8px;align-items:end"><div><label for="i-amount" style="margin-top:0">Add BRK</label><input id="i-amount" inputmode="numeric" style="width:110px" required></div><button class="btn ghost">Add credit</button></form></div>
      <p class="dim small" id="i-price"></p>
    </div>
    <div class="card">
      <div class="chat" id="i-chat" aria-live="polite"></div>
      <form id="i-form">
        <label for="i-via" style="margin-top:0">Who answers</label>
        <select id="i-via"><option value="site">The site's model</option><option value="miners">A miner's graphics card</option></select>
        <label for="i-q">Your question</label>
        <textarea id="i-q" rows="3" maxlength="2000" required></textarea>
        <div class="actions"><button class="btn" id="i-ask">Ask</button><button type="button" class="btn ghost" id="i-new">New conversation</button></div>
      </form>
    </div>
    <div class="msg" id="i-msg" hidden></div>
  </section>

  <section id="wallets" hidden>
    <h1>Wallets and backup</h1>
    <p class="lead">Your keys stay on this computer, in the brinkcoin-data folder. Without a copy of them, your coins are lost.</p>
    <div class="card"><h2>Wallets on this computer</h2><ul class="list" id="w-list"></ul></div>
    <form class="card" id="w-form">
      <h2>Create or import a wallet</h2>
      <label for="w-name">Name</label><input id="w-name" maxlength="30" pattern="[A-Za-z0-9_-]+" title="Letters, numbers, - and _" required>
      <label for="w-secret">Secret key to import (leave empty for a brand new wallet)</label><input id="w-secret" class="mono" type="password" autocomplete="off">
      <div class="actions"><button class="btn">Save the wallet</button></div>
    </form>
    <div class="card">
      <h2>Backup and secret key</h2>
      <div class="actions" style="margin-top:0"><button class="btn" id="w-backup">Back up my wallets to a file</button><button class="btn ghost" id="w-show">Show the secret key of this wallet</button></div>
      <p class="mono msg bad" id="w-key" hidden></p>
    </div>
    <div class="msg" id="w-msg" hidden></div>
    <div class="actions"><button class="btn ghost" id="w-quit">Close the wallet</button></div>
  </section>
</main>
</div>
<script>
const key = new URLSearchParams(location.search).get("k") || "";
const $ = (id) => document.getElementById(id);
const fmt = (n) => Number(n).toLocaleString("en-US");
const short = (a) => a.length > 20 ? a.slice(0, 11) + "…" + a.slice(-4) : a;
let state = null, turns = [], shown = null, filter = "all";
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Counts the balance up or down to its new value instead of jumping. */
function count(to) {
  const node = $("h-balance"), from = shown;
  shown = to;
  if (from === null || from === to || calm) { node.textContent = fmt(to); return; }
  if (to > from) { const big = $("h-big"); big.classList.remove("up"); void big.offsetWidth; big.classList.add("up"); }
  const began = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - began) / 700);
    if (shown !== to) return;
    node.textContent = fmt(Math.round(from + (to - from) * (1 - Math.pow(1 - t, 3))));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function toast(text) {
  const t = el("div", "toast", text); t.setAttribute("role", "status");
  document.body.append(t); setTimeout(() => t.remove(), 7000);
  if (document.hidden) { document.title = text + " — Brinkcoin Wallet"; }
}
addEventListener("focus", () => { document.title = "Brinkcoin Wallet"; });
/** The balance after each confirmed entry, oldest first, rebuilt backwards from today's balance. */
function chart(s) {
  let bal = s.balance; const pts = [bal];
  for (const e of s.history) { if (e.block === null) continue; bal += e.direction === "in" ? -e.amount : e.amount + e.fee; pts.push(Math.max(0, bal)); }
  pts.reverse();
  $("h-chart").hidden = pts.length < 3;
  if (pts.length < 3) return;
  const top = Math.max.apply(null, pts) || 1;
  const d = pts.map((v, i) => (i ? "L" : "M") + (i / (pts.length - 1) * 300).toFixed(1) + "," + (66 - v / top * 60).toFixed(1)).join(" ");
  $("h-line").setAttribute("d", d); $("h-area").setAttribute("d", d + " L300,70 L0,70 Z");
}
function tick() {
  if (!state || !state.lastTime || state.height === 0) { $("h-elapsed").textContent = "…"; return; }
  const ms = Math.max(0, Date.now() - state.lastTime), sec = Math.floor(ms / 1000), late = ms > state.blockMs;
  $("h-elapsed").textContent = Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
  $("h-bar").style.width = Math.min(100, ms / state.blockMs * 100) + "%";
  $("h-timer").classList.toggle("late", late);
  $("h-next").textContent = late ? "· past the " + state.blockMs / 1000 + "-second target, it can land at any moment" : "· time since block " + fmt(state.height) + ", target " + state.blockMs / 1000 + " seconds";
}
function activity() {
  const q = $("a-search").value.trim().toLowerCase();
  const rows = state.history.filter((e) => (filter === "all" || (filter === "mined" ? e.mined : e.direction === filter && !e.mined)) && (!q || e.other.toLowerCase().includes(q) || String(e.block) === q.replace("#", "") || e.id.includes(q)));
  fill($("a-list"), rows.map(entry), state.history.length ? "Nothing matches." : "No activity yet.");
}

async function api(path, body) {
  const res = await fetch("/api/" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", "x-brk-key": key },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && data.error) || "The wallet program refused (" + res.status + ").");
  return data;
}
function say(id, text, bad) { const el = $(id); el.textContent = text; el.classList.toggle("bad", !!bad); el.hidden = !text; }
function rate(h) { const u = ["H/s", "kH/s", "MH/s", "GH/s", "TH/s"]; let i = 0; while (h >= 1000 && i < 4) { h /= 1000; i++; } return (i ? h.toFixed(2) : Math.round(h)) + " " + u[i]; }
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
function entry(e) {
  const li = el("li");
  li.append(el("span", "tag", e.block === null ? "waiting" : "#" + e.block));
  const mid = el("div", "cut");
  mid.append(el("div", "cut", (e.direction === "in" ? "From " : "To ") + e.other));
  mid.append(el("div", "dim small cut", e.block === null ? "Not in a block yet" : e.confirmations + " confirmation" + (e.confirmations === 1 ? "" : "s") + (e.fee ? " · fee " + e.fee + " BRK" : "")));
  li.append(mid, el("span", "amt " + (e.direction === "in" ? "in" : ""), (e.direction === "in" ? "+" : "−") + fmt(e.amount) + " BRK"));
  li.title = e.id;
  return li;
}
function fill(list, items, empty) { list.replaceChildren(...(items.length ? items : [el("li", "dim", empty)])); if (!items.length) list.firstChild.style.display = "block"; }

function render() {
  const s = state;
  $("down").hidden = true;
  $("dot").classList.toggle("ok", s.synced);
  $("sync").textContent = s.synced ? "In sync · block " + fmt(s.height) : "Block " + fmt(s.height) + " · the network cannot be reached right now";
  $("h-name").textContent = s.name;
  count(s.balance);
  chart(s); tick();
  $("t-mined").textContent = fmt(s.totals.mined) + " BRK";
  $("t-blocks").textContent = fmt(s.totals.blocks);
  $("t-received").textContent = fmt(s.totals.received) + " BRK";
  $("t-sent").textContent = fmt(s.totals.sent) + " BRK";
  if (s.news) toast(s.news);
  $("h-spendable").textContent = s.spendable !== s.balance ? fmt(s.spendable) + " BRK available; the rest is leaving in a transfer that waits for its block." : "";
  $("h-height").textContent = fmt(s.height);
  $("h-rate").textContent = s.network ? rate(s.network.hashrate) : "—";
  $("h-reward").textContent = s.network ? fmt(s.network.reward) + " BRK" : "—";
  say("h-news", s.news);
  const nd = s.node;
  $("n-status").textContent = nd ? "On, port " + nd.port + (s.synced ? " · in sync" : " · serving the copy on this computer while the network cannot be reached") : "Off. Another program uses the node's port, or the wallet was started with --no-node.";
  $("n-how").hidden = !nd;
  $("n-height").textContent = fmt(s.height);
  $("n-answered").textContent = nd ? fmt(nd.answered) : "—";
  $("n-kept").textContent = nd ? fmt(nd.kept) + (nd.held ? " · " + nd.held + " transfer(s) waiting here" : "") : "—";
  const main = nd && nd.peers.find((p) => p.main);
  if (nd && main && main.state !== "in sync") $("n-status").textContent = "On, port " + nd.port + " · " + (main.state === "unreachable" ? "working alone: the main node cannot be reached" : main.state === "behind" ? "ahead of the main node, handing its blocks over" : main.state === "other branch" ? "on a branch with more work than the main node's" : "the main node sent blocks this node refused");
  if (nd) fill($("n-peers"), nd.peers.map((p) => {
    const li = el("li"); const good = p.state === "in sync" || p.state === "behind";
    li.append(el("b", "", p.main ? "Main node" : "Node"), el("span", "mono dim cut", p.url), el("span", good ? "small" : "small bad", p.state + (p.height === null ? "" : " · block " + fmt(p.height)) + (p.note ? " · " + p.note : "")));
    if (!p.main && nd.saved.includes(p.url)) { const b = el("button", "btn ghost sm", "Remove"); b.onclick = () => act("n-msg", () => api("peers", { url: p.url, remove: true }), "Node removed."); li.append(b); }
    return li;
  }).concat(nd.saved.filter((u) => !nd.peers.some((p) => p.url === u)).map((u) => { const li = el("li"); li.append(el("b", "", "Node"), el("span", "mono dim cut", u), el("span", "small dim", "checking…")); return li; })), "No node yet.");
  $("n-local").textContent = nd ? nd.local : "";
  $("n-lan").textContent = nd ? (nd.lan || "No network address found on this computer.") : "";
  document.querySelectorAll(".f-fee").forEach((e) => (e.textContent = s.fee));
  $("s-can").textContent = "You can send up to " + fmt(Math.max(0, s.spendable - s.fee)) + " BRK.";
  $("r-address").textContent = s.address;
  fill($("h-latest"), s.history.slice(0, 5).map(entry), "Nothing yet. Mine a block or ask someone to send you BRK.");
  activity();
  $("a-more").textContent = s.historyTotal > s.history.length ? "Showing the latest " + s.history.length + " of " + s.historyTotal + ". The export holds them all." : "";
  const names = Object.keys(s.contacts).sort();
  const pick = $("s-contact"), chosen = pick.value;
  pick.replaceChildren(new Option("Choose a contact, or type an address below", ""), ...names.map((n) => new Option(n, s.contacts[n])));
  pick.value = chosen;
  fill($("k-list"), names.map((n) => {
    const li = el("li"); li.append(el("b", "", n), el("span", "mono dim cut", s.contacts[n]));
    const b = el("button", "btn ghost sm", "Remove"); b.onclick = () => act("k-msg", () => api("contacts", { name: n, address: null }), "Contact removed."); li.append(b); return li;
  }), "No contact yet.");
  fill($("w-list"), s.wallets.map((w) => {
    const li = el("li"); li.append(el("b", "", w.name), el("span", "mono dim cut", w.address + " · " + fmt(w.balance) + " BRK"));
    if (w.name === s.name) li.append(el("span", "tag", "in use"));
    else { const b = el("button", "btn ghost sm", "Use"); b.onclick = () => { $("w-key").hidden = true; act("w-msg", () => api("wallet", { name: w.name }), "Now using " + w.name + "."); }; li.append(b); }
    return li;
  }), "");
}
async function refresh() {
  try { state = await api("state"); render(); } catch (e) { $("down").hidden = false; $("dot").classList.remove("ok"); $("sync").textContent = "Not connected"; }
}
async function act(msgId, work, done) {
  say(msgId, "Working…");
  try { const out = await work(); say(msgId, typeof done === "function" ? done(out) : done); await refresh(); return out; }
  catch (e) { say(msgId, e.message, true); return null; }
}
function show(tab) {
  document.querySelectorAll("main > section").forEach((s) => (s.hidden = s.id !== tab));
  document.querySelectorAll("nav button").forEach((b) => b.toggleAttribute("aria-current", b.dataset.tab === tab));
  document.querySelector("nav button[data-tab=" + tab + "]").setAttribute("aria-current", "page");
  if (tab === "ai") credit();
}
document.querySelectorAll("nav button").forEach((b) => (b.onclick = () => show(b.dataset.tab)));
document.querySelectorAll("[data-go]").forEach((b) => (b.onclick = () => show(b.dataset.go)));

// ---- send
let quote = null;
$("s-contact").onchange = (e) => { if (e.target.value) $("s-to").value = e.target.value; };
$("s-all").onclick = () => { $("s-amount").value = "all"; };
$("s-form").onsubmit = async (e) => {
  e.preventDefault(); $("s-confirm").hidden = true;
  quote = await act("s-msg", () => api("quote", { to: $("s-to").value.trim(), amount: $("s-amount").value.trim() }), "");
  if (!quote) return;
  $("c-amount").textContent = fmt(quote.amount); $("c-to").textContent = quote.label;
  $("c-fee").textContent = quote.fee ? "Plus " + quote.fee + " BRK fee for the miner: " + fmt(quote.amount + quote.fee) + " BRK leave your wallet." : "No fee: this transfer pays for Brink AI.";
  $("s-confirm").hidden = false;
};
$("c-no").onclick = () => { $("s-confirm").hidden = true; };
$("c-yes").onclick = async () => {
  $("c-yes").disabled = true;
  const out = await act("s-msg", () => api("send", { to: quote.to, amount: quote.amount }), (o) => "Sent. It will be confirmed in the next block. Transfer number: " + o.id);
  $("c-yes").disabled = false;
  if (out) { $("s-confirm").hidden = true; $("s-amount").value = ""; }
};
$("r-copy").onclick = async () => { try { await navigator.clipboard.writeText(state.address); $("r-copy").textContent = "Copied"; } catch { $("r-copy").textContent = "Select the address and copy it"; } setTimeout(() => ($("r-copy").textContent = "Copy the address"), 2000); };
$("a-export").onclick = () => act("a-msg", () => api("export", {}), (o) => o.lines + " line(s) written to " + o.file);
$("n-form").onsubmit = async (e) => { e.preventDefault(); if (await act("n-msg", () => api("peers", { url: $("n-peer").value.trim() }), "Node added.")) e.target.reset(); };
$("n-test").onclick = async () => {
  const b = $("n-test"); b.disabled = true; b.textContent = "Testing…";
  try { const out = await api("node/check"); const list = $("n-checks"); list.hidden = false; fill(list, out.checks.map((c) => { const li = el("li"); li.style.display = "block"; li.append(el("span", c.ok ? "" : "bad", (c.ok ? "✓ " : "✗ ") + c.text)); return li; }), ""); }
  catch (error) { toast(error.message); }
  b.disabled = false; b.textContent = "Test my node";
};
$("k-form").onsubmit = async (e) => { e.preventDefault(); if (await act("k-msg", () => api("contacts", { name: $("k-name").value.trim(), address: $("k-address").value.trim() }), "Contact saved.")) e.target.reset(); };
$("w-form").onsubmit = async (e) => { e.preventDefault(); $("w-key").hidden = true; if (await act("w-msg", () => api("wallet", { name: $("w-name").value.trim(), secret: $("w-secret").value.trim() }), (o) => "Wallet saved and in use. Address: " + o.address)) e.target.reset(); };
$("w-backup").onclick = () => act("w-msg", () => api("backup", {}), (o) => "Backup written to " + o.file + ". Copy this file to a USB key or another safe place: whoever has it can spend your coins.");
$("w-show").onclick = async () => { const k = $("w-key"); if (!k.hidden) { k.hidden = true; return; } try { const o = await api("secret", {}); k.textContent = o.secretKey + "  — never show it to anyone."; k.hidden = false; } catch (e) { say("w-msg", e.message, true); } };
$("w-quit").onclick = async () => { try { await api("quit", {}); } catch {} document.body.replaceChildren(el("p", "msg", "The wallet is closed. You can close this tab.")); document.body.style.padding = "40px"; };

// ---- Brink AI
async function credit() {
  try { const i = await api("ai/info"); $("i-credit").textContent = fmt(i.credit); $("i-price").textContent = "The site's model costs " + i.price + " BRK an answer, a miner's card " + i.minerPrice + " BRK (" + i.cards + " card" + (i.cards === 1 ? "" : "s") + " online). New credit counts after the next block."; }
  catch (e) { $("i-price").textContent = e.message; }
}
$("i-top").onsubmit = async (e) => { e.preventDefault(); if (await act("i-msg", () => api("ai/topup", { amount: Number($("i-amount").value) }), "Sent to your AI credit, with no fee. It counts after the next block, about a minute.")) e.target.reset(); };
$("i-new").onclick = () => { turns = []; $("i-chat").replaceChildren(); say("i-msg", ""); };
$("i-form").onsubmit = async (e) => {
  e.preventDefault();
  const q = $("i-q").value.trim(); if (!q) return;
  const chat = $("i-chat"); chat.append(el("div", "bubble me", q));
  const wait = el("div", "bubble ai dim", $("i-via").value === "miners" ? "Waiting for a miner's card (up to 3 minutes)…" : "Thinking…"); chat.append(wait); chat.scrollTop = chat.scrollHeight;
  $("i-ask").disabled = true; $("i-q").value = ""; say("i-msg", "");
  try {
    const o = await api("ai/ask", { question: q, via: $("i-via").value, history: turns });
    wait.className = "bubble ai"; wait.textContent = o.answer;
    turns.push({ role: "user", text: q }, { role: "assistant", text: o.answer });
    $("i-credit").textContent = fmt(o.credit);
    say("i-msg", o.cost + " BRK spent · " + fmt(o.credit) + " BRK of AI credit left.");
  } catch (err) { wait.remove(); chat.lastChild && chat.lastChild.remove(); $("i-q").value = q; say("i-msg", err.message, true); }
  $("i-ask").disabled = false; chat.scrollTop = chat.scrollHeight;
};

document.querySelectorAll("[data-filter]").forEach((b) => (b.onclick = () => { filter = b.dataset.filter; document.querySelectorAll("[data-filter]").forEach((o) => o.setAttribute("aria-pressed", String(o === b))); activity(); }));
$("a-search").oninput = () => { if (state) activity(); };
document.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = async () => { try { await navigator.clipboard.writeText($(b.dataset.copy).textContent); b.textContent = "Copied"; } catch { b.textContent = "Select and copy"; } setTimeout(() => (b.textContent = "Copy"), 2000); }));
setInterval(tick, 1000);
show("home");
refresh();
setInterval(refresh, 5000);
</script>
</body>
</html>`;
