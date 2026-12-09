# Authority SEO Pod

An SEO agent that runs on Cloudflare Workers. It takes SEO tasks over HTTP or from a task hub, does the work at the edge, and keeps a ledger of every task in D1.

It is one of the [futr.work](https://futr.work) pods: small, single-purpose agents that each own one job and talk to a shared hub.

---

## What it does

| Action | What you get |
|--------|--------------|
| `crawler_policy` | A `robots.txt` that lets AI search and citation crawlers in (PerplexityBot, OAI-SearchBot, Claude-Web, Applebot-Extended) and gates training scrapers (GPTBot, CCBot, Bytespider). |
| `schema` | Valid Schema.org JSON-LD for `Organization`, `WebSite`, `Article` and `LocalBusiness`. |
| `meta` | Title (60 characters or fewer), meta description (155 or fewer), keyword alignment and OpenGraph tags. |
| `audit` | A crawl of a live page with a 16-point technical check and an AI-citation readiness score. |
| `seo_fixpack` | A complete fix pack for a site: crawler policy, schema and metadata in one result. |
| `submit_indexnow` | Submits changed URLs to IndexNow (Bing, Yandex, Seznam). |
| `google_serp` | Live Google results for a query, with competing pages ranked. |
| `exa_research` | Semantic research on a topic through Exa. |
| `content_quality` | Flags thin, repetitive or machine-sounding copy and suggests rewrites. |
| `blog_refresher` | A refresh plan for an existing post, built from the pages outranking it and the questions it doesn't answer yet. |
| `reddit_serp` | The Reddit threads ranking for a topic, plus a checklist for sharing your post with a canonical link back. |
| `rag_audit` | Checks how well a page chunks for AI retrieval and whether it ships an `llms.txt`. |

---

## Endpoints

| Route | Auth | Purpose |
|-------|------|---------|
| `GET /health` | open | Liveness and pod identity. Returns no task data. |
| `GET /` | required | The pod cockpit: task runner, live ledger and status. |
| `POST /api/task` | required | Run an SEO task. |
| `GET /api/tasks` | required | Read the task ledger. |

Everything except `/health` needs `Authorization: Bearer <token>`. The cockpit also accepts HTTP Basic auth with the token as the password. Without a token configured, the pod fails closed and serves `/health` only.

---

## How it fits together

- **Hub:** the pod binds to a task hub over a Cloudflare service binding. It listens for `task.assigned`, runs the task and emits `task.completed`.
- **Heartbeat:** a cron trigger (`*/5 * * * *`) reports pod health to the hub every five minutes.
- **Storage:** tasks and results live in a D1 database. Local runs use SQLite.

---

## Develop

Requires Node 22 or newer and [just](https://github.com/casey/just).

```bash
npm install
just dev      # run the pod locally
just test     # test suite
just check    # type check
```

Deploying needs your own Cloudflare account. Set the D1 `database_id` in `wrangler.jsonc` and the hub URL in `FACTORY_HUB_URL`, then:

```bash
just cf-schema authority-seo-pod-db   # apply the D1 schema
just cf-deploy                        # deploy the Worker
```
