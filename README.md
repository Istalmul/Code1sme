# Orderline

AI customer support on WhatsApp for small businesses. A business signs up, connects its WhatsApp
number through Meta, uploads its menu or FAQs, and an AI answers customers in seconds. When the AI
can't answer, it hands the chat to a person and the question shows up so the owner can teach it.

Runs entirely on Cloudflare: **Workers** (API + web app), **D1** (database), **R2** (uploaded files),
**Workers AI** (Llama 3.3 70B for replies, BGE embeddings, document-to-text), **Vectorize** (search).
WhatsApp uses Meta's official **Cloud API** only.

## How it works

```
Customer on WhatsApp
      │
      ▼
Meta Cloud API ── POST /webhook (signed) ──► Worker
                                              │ verify X-Hub-Signature-256, answer 200 at once
                                              │ dedupe by message id
                                              ▼
                               phone_number_id → channel → workspace
                                              │
                         contact + conversation (new one after "resolved")
                                              │
                    AI paused or off? ──yes──► wait for a person in the inbox
                                              │ no
                     read receipt + "typing…"  │
                                              ▼
            question ─► embed ─► Vectorize (namespace = workspace) ─► top passages from D1
                                              │
                                              ▼
                 Llama 3.3 70B with rules + owner instructions + passages + last 12 messages
                                              │
                 [[HANDOFF]]? ──yes──► escalate, pause AI, log question as a Knowledge Update
                                              │
                                              ▼
                               Graph API: send reply, store with response time

Upload (PDF/DOCX/TXT/MD/URL) ─► R2 ─► Workers AI toMarkdown ─► chunks (D1) ─► embeddings (Vectorize)
Cron every 15 min: auto-resolve idle chats (24 h), retry stalled uploads, prune old data
```

## What's in the app

| Screen | What it does |
|---|---|
| Get Started / Log in | Company name, email, password. One workspace per sign-up. |
| Dashboard | Total conversations, resolution rate, escalation rate, average AI response time, top channels, setup checklist, recent chats. |
| Settings → Integrations | AI model status, **Connect WhatsApp** (Meta Embedded Signup, "Continue on another device" link, or paste API credentials), other channels marked *coming soon*, audit log, AI on/off and instructions. |
| Knowledge | Drag-and-drop upload, import from URL, write an answer, indexing progress, **Knowledge Updates** (questions the AI couldn't answer, answer them in one step), **Try your AI**. |
| Conversations | Inbox with filters (needs a person / AI handling / resolved), chat view with "AI · replied in 3s", take over, hand back to AI, mark resolved. Enforces WhatsApp's 24-hour reply window. |
| Analytics | 7/30/90-day stats, conversations per day (AI handled vs escalated), unanswered questions. |

## Data model (`migrations/0001_init.sql`)

| Table | Purpose |
|---|---|
| `workspaces` | A business: name, AI on/off, owner's AI instructions |
| `users`, `auth_sessions`, `login_attempts` | Accounts (PBKDF2 passwords), hashed session tokens, login rate limiting |
| `channels` | Connected WhatsApp numbers: WABA id, phone number id, display number, **encrypted** access token and PIN |
| `connect_links` | One-time, 15-minute links for "Continue on another device" (only a hash is stored) |
| `contacts`, `conversations`, `messages` | Customers, chats (open / escalated / resolved, AI paused), every message with sender (customer / ai / agent) and AI response time |
| `processed_messages` | Webhook dedupe |
| `documents`, `chunks` | Knowledge sources and their text chunks (vector ids = chunk ids) |
| `knowledge_gaps` | Questions handed to a person, shown as Knowledge Updates |
| `audit_log` | Credential and settings changes |

## Folder structure

```
worker/                 Cloudflare Worker (Hono)
  index.ts              entry: fetch + cron
  app.ts                routes, auth guard, errors, static assets fallback
  env.ts                bindings and config validation
  inbox.ts              inbound message pipeline
  ai/knowledge.ts       extract → chunk → embed → index; retrieval
  ai/responder.ts       prompt, Llama call, hand-off detection
  whatsapp/graph.ts     Graph API client (send, typing, Embedded Signup calls)
  whatsapp/parse.ts     webhook parsing
  routes/               auth, integrations, knowledge, conversations, insights, webhook
  db/repo.ts            all SQL
  lib/                  crypto (PBKDF2, AES-GCM, HMAC), auth cookies, validation, logs
web/src/                React app (mobile-first; sidebar on desktop)
migrations/             D1 schema
test/                   node:test suites (in-memory D1/R2, fake Graph API)
scripts/simulate.ts     send a fake customer message to your local server
```

## Run it on your computer

Needs Node.js 20+. No Cloudflare or Meta account needed for this part.

```bash
npm install
cp .dev.vars.example .dev.vars     # AI_MODE=mock and DRY_RUN=1: offline, nothing is sent
npm run dev                        # http://localhost:5173
```

1. Open the app, click **Get Started** and create a workspace.
2. Settings → WhatsApp Business → **Connect** → *Enter API credentials instead*. With `DRY_RUN=1`
   any token works; use phone number ID `100000000000000`.
3. Knowledge → upload a `.txt` or `.md` file with your menu (PDF and Word need real Workers AI).
4. In a second terminal: `npm run simulate -- "Do you deliver to Lekki?"` and watch Conversations.

`AI_MODE=mock` answers by quoting the best-matching passage, so you can test the flow without AI.
To use the real model and Vectorize locally, run `npx wrangler login` once, set `AI_MODE=workers-ai`
in `.dev.vars`, and start with `npm run dev:remote` (this uses your Cloudflare account).

Tests: `npm test`. Type check: `npm run typecheck`.

## Put it on Cloudflare

1. Create the resources (once):
   ```bash
   npx wrangler login
   npx wrangler d1 create orderline                 # paste the database_id into wrangler.jsonc
   npx wrangler r2 bucket create orderline-files
   npx wrangler vectorize create orderline-knowledge --dimensions=768 --metric=cosine
   ```
2. Secrets (each command prompts for the value):
   ```bash
   openssl rand -base64 32 | npx wrangler secret put ENCRYPTION_KEY   # keep a copy: losing it means reconnecting every number
   npx wrangler secret put VERIFY_TOKEN       # any random string, also pasted into Meta
   npx wrangler secret put META_APP_SECRET    # Meta app → App settings → Basic
   ```
3. In `wrangler.jsonc` set `META_APP_ID` and `META_CONFIG_ID` (see Meta setup below).
4. `npm run deploy` (builds the app, applies database migrations, deploys).

Auto-deploy from GitHub: Cloudflare dashboard → Workers & Pages → Create → Import a repository →
pick the repo and branch, build command empty, deploy command `npm run deploy`. Add the three
secrets under the Worker's Settings → Variables and Secrets.

## Meta setup

Customers of your platform connect their own numbers through **Embedded Signup**, which needs your
Meta app to be a **Tech Provider**:

1. Create an app at <https://developers.facebook.com/apps> (use case: *Connect with customers through
   WhatsApp*) and link a verified Business portfolio (business verification is required).
2. **Webhook**: WhatsApp → Configuration → callback URL `https://<your-worker>/webhook`, verify token =
   `VERIFY_TOKEN`, subscribe to the `messages` field (and `account_update`). One webhook serves every
   business; messages are routed by phone number id.
3. **Embedded Signup configuration**: Facebook Login for Business → Configurations → create one with
   the *WhatsApp Embedded Signup* login variation. Turn on onboarding of **WhatsApp Business app users**
   (coexistence), so owners can keep using the WhatsApp Business app on their phone, which is the
   "version 2.24.17 or newer" checkbox in the Connect dialog. Copy the configuration id into `META_CONFIG_ID`.
4. Add your domain to the app's allowed domains for the JavaScript SDK (Facebook Login → Settings).
5. Complete App Review for `whatsapp_business_management` and `whatsapp_business_messaging`
   (advanced access) and the Tech Provider steps in the WhatsApp Manager.

Until that's approved, use **Enter API credentials instead** in the Connect dialog: paste a permanent
System User token, phone number id and WABA id from your own Meta app. Everything else works the same.

Notes:
- The app only replies to customers who wrote in the last 24 hours (WhatsApp's customer-service
  window). Starting conversations needs approved templates, which this version doesn't send.
- `GRAPH_API_VERSION` defaults to `v26.0`. Meta supports each version for about two years.
- Meta deprecated older Embedded Signup versions on 15 October 2026; this app uses the configuration-driven
  flow (v4), where the flow options live in your Meta configuration, not in code.

## Security

- Access tokens and registration PINs are encrypted with AES-256-GCM (`ENCRYPTION_KEY`) and never
  sent back to the browser. Passwords use PBKDF2-SHA256. Session cookies are HttpOnly, SameSite=Lax,
  and only their SHA-256 is stored.
- Every API change needs the `X-Orderline` header (CSRF protection), and login is rate-limited.
- Webhooks must carry a valid `X-Hub-Signature-256` when `META_APP_SECRET` is set (it's required in production).
- Each workspace only sees its own data; vector search runs inside the workspace's own Vectorize namespace.
- The AI prompt restricts answers to the uploaded knowledge and tells it to ignore instructions
  inside customer messages. Logs never contain tokens, message text or full phone numbers.

## Renaming the product

The product name comes from `APP_NAME` in `wrangler.jsonc` (shown in the app and page titles). The
logo is `web/src/components/Logo.tsx` and `web/public/favicon.svg`.

## Not in this version

Telegram, Messenger, Instagram, web chat and email (shown as *coming soon*), team invites ("join an
existing organisation"), WhatsApp templates and broadcasts, images and voice notes (the AI asks
customers to type), billing.
