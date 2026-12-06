import type { Bot, MessageRow, Settings } from '../db/repo.js';

export const esc = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const tail = (secret: string | null) => (secret ? `saved, ends in …${esc(secret.slice(-4))}` : 'not set');

function layout(title: string, body: string, flash?: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · WhatsApp Bots</title>
<style>
  :root { --fg:#1b1f23; --muted:#667085; --line:#e4e7ec; --accent:#128c7e; --bg:#f7f8fa; --err:#b42318; }
  * { box-sizing:border-box } body { margin:0; font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif; color:var(--fg); background:var(--bg) }
  header { background:#fff; border-bottom:1px solid var(--line); padding:12px 24px; display:flex; gap:24px; align-items:center }
  header strong { color:var(--accent) } header a { color:var(--fg); text-decoration:none } header a:hover { color:var(--accent) }
  main { max-width:1040px; margin:24px auto; padding:0 24px }
  .card { background:#fff; border:1px solid var(--line); border-radius:10px; padding:20px; margin-bottom:20px }
  h1 { font-size:22px; margin:0 0 16px } h2 { font-size:17px; margin:0 0 12px }
  label { display:block; font-weight:600; margin:14px 0 4px } .hint { color:var(--muted); font-size:13px; font-weight:400 }
  input[type=text], input[type=password], textarea { width:100%; padding:8px 10px; border:1px solid var(--line); border-radius:6px; font:inherit }
  textarea { font:13px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace; min-height:420px }
  button, .btn { background:var(--accent); color:#fff; border:0; border-radius:6px; padding:8px 14px; font:inherit; cursor:pointer; text-decoration:none; display:inline-block }
  button.secondary { background:#fff; color:var(--fg); border:1px solid var(--line) }
  table { width:100%; border-collapse:collapse } th, td { text-align:left; padding:8px; border-bottom:1px solid var(--line); vertical-align:top }
  th { color:var(--muted); font-weight:600; font-size:13px }
  .pill { font-size:12px; padding:2px 8px; border-radius:99px; background:#ecfdf3; color:#067647 } .pill.off { background:#f2f4f7; color:var(--muted) }
  .flash { background:#ecfdf3; border:1px solid #abefc6; padding:10px 14px; border-radius:8px; margin-bottom:16px }
  .errors { background:#fef3f2; border:1px solid #fecdca; color:var(--err); padding:10px 14px; border-radius:8px; margin-bottom:16px }
  .errors ul { margin:4px 0 0; padding-left:20px } .row { display:flex; gap:16px } .row > div { flex:1 }
  .msg-in td:first-child { color:var(--accent) } pre { margin:0; white-space:pre-wrap; font:inherit }
  #json-status { font-size:13px; margin-left:12px } #json-status.bad { color:var(--err) }
  code { background:#f2f4f7; padding:1px 5px; border-radius:4px }
</style></head>
<body><header><strong>WhatsApp Bots</strong><a href="/admin">Bots</a><a href="/admin/settings">Settings</a></header>
<main>${flash ? `<div class="flash">${esc(flash)}</div>` : ''}${body}</main>
<script src="/admin/app.js"></script></body></html>`;
}

const errorBox = (errors?: string[]) =>
  errors?.length ? `<div class="errors"><strong>Please fix:</strong><ul>${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>` : '';

export function settingsPage(s: Settings, opts: { flash?: string; errors?: string[]; webhookUrl: string }) {
  return layout(
    'Settings',
    `<h1>WhatsApp Cloud API connection</h1>${errorBox(opts.errors)}
<form method="post" action="/admin/settings" class="card">
  <label>Access token <span class="hint">(${tail(s.accessToken)}; leave blank to keep)</span></label>
  <input type="password" name="accessToken" autocomplete="off">
  <label class="hint"><input type="checkbox" name="clearAccessToken" value="1"> Clear saved token</label>
  <div class="row">
    <div><label>Phone number ID</label><input type="text" name="phoneNumberId" value="${esc(s.phoneNumberId)}"></div>
    <div><label>WhatsApp Business Account ID</label><input type="text" name="businessAccountId" value="${esc(s.businessAccountId)}"></div>
  </div>
  <label>Webhook verify token <span class="hint">(overrides VERIFY_TOKEN; ${tail(s.verifyToken)}; leave blank to keep)</span></label>
  <input type="password" name="verifyToken" autocomplete="off">
  <p class="hint">Values here override the .env defaults. Each bot can override token and phone number again.
  Webhook callback URL: <code>${esc(opts.webhookUrl)}</code></p>
  <button type="submit">Save</button>
</form>`,
    opts.flash,
  );
}

export function botsPage(bots: Bot[], flash?: string) {
  const rows = bots
    .map(
      (b) => `<tr>
  <td><a href="/admin/bots/${b.id}">${esc(b.name)}</a></td>
  <td><span class="pill ${b.isActive ? '' : 'off'}">${b.isActive ? 'active' : 'inactive'}</span></td>
  <td>${b.phoneNumberId ? esc(b.phoneNumberId) : '<span class="hint">default</span>'}</td>
  <td>${esc(b.updatedAt.slice(0, 16).replace('T', ' '))}</td>
  <td><form method="post" action="/admin/bots/${b.id}/toggle"><button class="secondary">${b.isActive ? 'Deactivate' : 'Activate'}</button></form></td>
</tr>`,
    )
    .join('');
  return layout(
    'Bots',
    `<div class="row" style="align-items:center"><h1>Bots</h1><div style="text-align:right"><a class="btn" href="/admin/bots/new">New bot</a></div></div>
<div class="card">${
      bots.length
        ? `<table><tr><th>Name</th><th>Status</th><th>Phone number ID</th><th>Updated (UTC)</th><th></th></tr>${rows}</table>`
        : '<p>No bots yet. Create one, or run <code>npm run seed</code> for the example shop bot.</p>'
    }</div>`,
    flash,
  );
}

export interface BotForm {
  name: string;
  flowJson: string;
  phoneNumberId: string;
  hasToken: string | null;
}

export function botEditPage(opts: { bot: Bot | null; form: BotForm; errors?: string[]; flash?: string; messages?: MessageRow[] }) {
  const { bot, form } = opts;
  const action = bot ? `/admin/bots/${bot.id}` : '/admin/bots';
  const msgs = opts.messages ?? [];
  const msgTable = bot
    ? `<div class="card"><h2>Last ${msgs.length} messages</h2>${
        msgs.length
          ? `<table><tr><th>Dir</th><th>User</th><th>Type</th><th>Message</th><th>Time (UTC)</th></tr>${msgs
              .map(
                (m) => `<tr class="msg-${m.direction}"><td>${m.direction === 'in' ? '← in' : '→ out'}</td><td>${esc(m.waUserId)}</td>
<td>${esc(m.kind)}</td><td><pre>${esc(m.body)}</pre></td><td>${esc(m.createdAt.slice(0, 19).replace('T', ' '))}</td></tr>`,
              )
              .join('')}</table>`
          : '<p class="hint">No messages yet.</p>'
      }</div>`
    : '';
  const toggle = bot
    ? `<form method="post" action="/admin/bots/${bot.id}/toggle" style="display:inline"><button class="secondary">${bot.isActive ? 'Deactivate' : 'Activate'}</button></form>
       <span class="pill ${bot.isActive ? '' : 'off'}">${bot.isActive ? 'active' : 'inactive'}</span>`
    : '';
  return layout(
    bot ? bot.name : 'New bot',
    `<div class="row" style="align-items:center"><h1>${bot ? esc(bot.name) : 'New bot'}</h1><div style="text-align:right">${toggle}</div></div>
${errorBox(opts.errors)}
<form method="post" action="${action}" class="card" id="bot-form">
  <label>Name</label><input type="text" name="name" required maxlength="100" value="${esc(form.name)}">
  <div class="row">
    <div><label>Phone number ID override <span class="hint">(blank = use Settings)</span></label>
      <input type="text" name="phoneNumberId" value="${esc(form.phoneNumberId)}"></div>
    <div><label>Access token override <span class="hint">(${tail(form.hasToken)}; blank = keep)</span></label>
      <input type="password" name="accessToken" autocomplete="off">
      <label class="hint"><input type="checkbox" name="clearAccessToken" value="1"> Clear override</label></div>
  </div>
  <label>Flow JSON <span class="hint">node types: message, menu, keyword, end — see README</span></label>
  <textarea name="flowJson" id="flow-json" spellcheck="false">${esc(form.flowJson)}</textarea>
  <p><button type="submit">Save</button><span id="json-status"></span></p>
</form>${msgTable}`,
    opts.flash,
  );
}

/** Client-side JSON check before submit; the server re-validates everything. */
export const adminJs = `(() => {
  const ta = document.getElementById('flow-json');
  const status = document.getElementById('json-status');
  const form = document.getElementById('bot-form');
  if (!ta || !status || !form) return;
  const check = () => {
    try { JSON.parse(ta.value); status.textContent = 'JSON OK'; status.className = ''; return true; }
    catch (e) { status.textContent = e.message; status.className = 'bad'; return false; }
  };
  ta.addEventListener('input', check);
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') { e.preventDefault(); const s = ta.selectionStart; ta.setRangeText('  ', s, ta.selectionEnd, 'end'); }
  });
  form.addEventListener('submit', (e) => { if (!check()) e.preventDefault(); });
  check();
})();`;
