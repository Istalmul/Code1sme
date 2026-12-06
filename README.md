# WhatsApp Bot Platform (Cloudflare Workers + D1)

A small multi-bot platform on the **official Meta WhatsApp Cloud API** (no Baileys, no whatsapp-web.js).
TypeScript + Hono on **Cloudflare Workers**, storage in **Cloudflare D1** (SQLite), server-rendered admin UI.

## Architecture

```
            Meta Cloud API
                 │  POST /webhook (JSON, X-Hub-Signature-256)
                 ▼
┌───────────────────────────────┐
│ Webhook  (routes/webhook.ts)  │  verify signature → validate envelope → parse text/button/list
│                               │  replies → ignore statuses & non-message events → 200 OK at once,
│                               │  replies continue in ctx.waitUntil()
└───────────────┬───────────────┘
                │ IncomingMessage[]
                ▼
┌───────────────────────────────┐
│ Router  (router.ts)           │  dedupe by wamid (atomic D1 insert) → pick bot by
│                               │  phone_number_id (+ user's last bot) → log inbound
└───────────────┬───────────────┘
                ▼
┌───────────────────────────────┐
│ Session store  (db/repo.ts)   │  D1 sessions(bot_id, wa_user_id) → current_node_id, updated_at
└───────────────┬───────────────┘
                ▼
┌───────────────────────────────┐
│ Flow engine  (flow/engine.ts) │  pure function: (flow, currentNode, input) →
│                               │  { messages[], nextNodeId | null }
└───────────────┬───────────────┘
                ▼
┌───────────────────────────────┐
│ Send API  (whatsapp/client.ts)│  POST graph.facebook.com/{ver}/{phone-number-id}/messages
│                               │  sendText / sendButtons / sendList, retries 429/5xx → log outbound
└───────────────────────────────┘
   Cron trigger (daily) → prune processed_messages older than 7 days
```

## Data model (D1, `migrations/0001_init.sql`)

| table                | key                       | columns |
|----------------------|---------------------------|---------|
| `settings`           | `id = 1` (single row)     | access_token, phone_number_id, business_account_id, verify_token, updated_at |
| `bots`               | `id`                      | name, flow_json, is_active, phone_number_id?, access_token? (overrides), created_at, updated_at |
| `sessions`           | `(bot_id, wa_user_id)`    | current_node_id, updated_at |
| `messages`           | `id`                      | bot_id, wa_user_id, direction (in/out), wa_message_id, kind, body, created_at |
| `processed_messages` | `wa_message_id`           | received_at (webhook dedupe) |

Credential precedence: **bot override → admin Settings → Worker secrets/vars**.
All SQL lives in `migrations/` and `src/db/repo.ts`, using syntax SQLite and Postgres share, so a
move to Postgres (e.g. via Hyperdrive) only means a new `repo.ts` implementation.

## Folder structure

```
.
├── wrangler.jsonc              # Worker, D1 binding, cron, non-secret vars
├── .dev.vars.example           # local secrets for `npm run dev`
├── migrations/0001_init.sql    # D1 schema
├── examples/shop-bot.json      # example flow (seeded)
├── scripts/
│   ├── seed.ts                 # inserts/updates the example shop bot (local or --remote)
│   └── simulate.ts             # posts a fake webhook to the local Worker
├── src/
│   ├── index.ts                # Worker entry: fetch + scheduled (cron)
│   ├── app.ts                  # Hono app, per-request config/repo/router
│   ├── config.ts               # env validation (zod)
│   ├── crypto.ts               # Web Crypto: signature check, constant-time compare
│   ├── log.ts                  # JSON logs (no secrets)
│   ├── router.ts               # bot selection, sessions, dedupe
│   ├── db/repo.ts              # all D1 queries
│   ├── flow/ schema.ts (validation) engine.ts (state machine)
│   ├── whatsapp/ client.ts parse.ts types.ts
│   ├── routes/ webhook.ts admin.ts
│   └── admin/views.ts          # HTML templates
└── test/                       # node:test: engine + webhook/admin (D1 shim on better-sqlite3)
```

## Run locally

Requires Node.js 20+. Nothing is sent to Cloudflare when running locally; `wrangler dev`
simulates the Worker and a local D1 database under `.wrangler/`.

```bash
npm install
cp .dev.vars.example .dev.vars   # DRY_RUN=1 by default: replies are logged, not sent
npm run seed                     # creates local tables + inserts "Sunny Corner Shop"
npm run dev                      # http://localhost:8787/admin
```

Test without a phone (in a second terminal):

```bash
npm run simulate -- hi
npm run simulate -- --reply "main::faq" "FAQs"
npm run simulate -- --reply "faq::payment" "Payment methods"
```

Replies show in the `npm run dev` output and on the bot's admin page.
Other scripts: `npm test`, `npm run typecheck`.

## Deploy to Cloudflare

You need a Cloudflare account (the free plan is enough). Run these from the project folder:

```bash
npx wrangler login                                  # opens the browser once
npx wrangler d1 create whatsapp-bot-platform        # prints a database_id
```

1. Paste the printed `database_id` into `wrangler.jsonc` (replace the zeros).
2. Set the secrets (each command prompts for the value):

   ```bash
   npx wrangler secret put ADMIN_PASSWORD     # required: /admin login, user "admin"
   npx wrangler secret put VERIFY_TOKEN       # any random string; also pasted into Meta
   npx wrangler secret put APP_SECRET         # Meta app secret (recommended)
   npx wrangler secret put WHATSAPP_TOKEN     # optional, you can paste it in the admin instead
   ```

3. Deploy (applies migrations, then uploads the Worker):

   ```bash
   npm run deploy
   npm run seed:remote                        # optional: example shop bot
   ```

Wrangler prints the URL, e.g. `https://whatsapp-bot-platform.<your-subdomain>.workers.dev`.
Open `/admin` there, log in as `admin`, and fill in **Settings**. Your webhook URL is
`https://…workers.dev/webhook`. To use your own domain, add a Custom Domain to the Worker in
the Cloudflare dashboard.

Logs: `npx wrangler tail`, or *Workers → whatsapp-bot-platform → Logs* in the dashboard.

## Meta setup

1. **Create an app** at <https://developers.facebook.com/apps> → *Create app* → use case
   *Connect with customers through WhatsApp* (or type *Business*), and link a Business portfolio.
2. **WhatsApp → API Setup.** Meta gives you a **test number**. Copy the **Phone number ID** and
   **WhatsApp Business Account ID** into *Admin → Settings*. Add your own phone under *To* as an
   allowed recipient (test numbers can only message up to 5 verified recipients).
3. **Access token.** The token on the API Setup page expires after ~24 h. For anything lasting,
   create a **System User** in Business Settings, assign it the app and the WhatsApp account, and
   generate a token with `whatsapp_business_messaging` and `whatsapp_business_management`.
   Paste it into *Admin → Settings*.
4. **Webhook.** *WhatsApp → Configuration → Webhook → Edit*:
   - Callback URL: `https://<your-worker>.workers.dev/webhook` (the Settings page shows it)
   - Verify token: the `VERIFY_TOKEN` secret (or the one saved in Settings)
   - Click *Verify and save*, then **subscribe to the `messages` field**.
5. **App secret.** *App settings → Basic → App secret* → `npx wrangler secret put APP_SECRET`.
6. Send "hi" from your phone to the test number.

Notes:
- Bots reply only inside WhatsApp's 24-hour customer-service window (they only ever answer a user's
  message, so this is always satisfied). Starting conversations needs approved templates (not covered).
- `GRAPH_API_VERSION` (in `wrangler.jsonc`) defaults to `v21.0` as specified. Meta supports each
  version for about two years, so for production set it to a current version (v26.0 at the time of writing).
- Messages in one webhook delivery are handled in order. Two deliveries for the same user that arrive
  at the same instant can run in parallel on Workers; that is rare for human typing speed. If you need
  strict ordering, route each user through a Durable Object.

## Security

- `ENVIRONMENT=production` (the default in `wrangler.jsonc`) refuses to serve `/admin` until
  `ADMIN_PASSWORD` is set. `.dev.vars.example` sets `ENVIRONMENT=development` for local use.
- With `APP_SECRET` set, every webhook POST must carry a valid `X-Hub-Signature-256`.
- Admin forms are validated server-side, protected against cross-site posts, and served with a strict CSP.
- App logs never include tokens, message bodies or full phone numbers (last 4 digits only).
  Cloudflare's own request logs (Workers Logs) record request URLs, which for the one-time
  `GET /webhook` verification include the verify token; those logs are private to your account.

## Writing flows

A flow is JSON with a `start` node id and a map of `nodes`. Ids: letters, digits, `_`, `-`.

```jsonc
{
  "start": "welcome",
  "invalidText": "Sorry, please pick an option.",          // optional, sent before a re-prompt
  "globalKeywords": [                                        // optional, checked from any node
    { "match": "exact", "keywords": ["menu"], "next": "main" }
  ],
  "nodes": {
    "welcome": { "type": "message", "text": "Hi!", "next": "main" },
    "main": {
      "type": "menu",
      "text": "Pick one",
      "style": "auto",          // auto | buttons (max 3, titles ≤ 20) | list (max 10, titles ≤ 24)
      "button": "Options",      // list button label
      "options": [
        { "id": "faq", "title": "FAQs", "description": "list only", "next": "faq" },
        { "id": "bye", "title": "Done", "next": "bye" }
      ]
    },
    "faq": {
      "type": "keyword",
      "text": "Ask me about delivery or returns",
      "rules": [
        { "match": "contains", "keywords": ["deliver", "shipping"], "next": "delivery" },
        { "match": "exact", "keywords": ["returns"], "next": "returns" }
      ],
      "fallback": "bye"          // optional; without it unknown input re-prompts
    },
    "bye": { "type": "end", "text": "Thanks! We'll follow up." }
  }
}
```

Behaviour:
- **message**: sends text, moves to `next` immediately.
- **menu**: sends reply buttons or a list and waits. Users can tap, type the option title, or type its number.
  Unknown input → `invalidText` + menu again.
- **keyword**: optionally sends `text`, waits, matches case-insensitively (`exact` or `contains`).
- **end**: sends text and deletes the session; the next message starts over.
- `/reset` from anywhere returns to `start`. If a flow is edited and the user's node no longer exists, they restart.

To extend: edit the flow JSON on the bot's admin page (validated before save: JSON syntax, node
references, WhatsApp length limits), or edit `examples/shop-bot.json` and re-run `npm run seed` (or `npm run seed:remote`).
To add a node type, extend the zod union in `src/flow/schema.ts` and the `run`/`render` switches
in `src/flow/engine.ts`; TypeScript will flag every place that needs a case.

### Routing several bots

Each bot answers on its phone number override, or the Settings/Worker-secret number. If several active
bots share a number, a user stays with the bot they last talked to; new users get the lowest bot id.
