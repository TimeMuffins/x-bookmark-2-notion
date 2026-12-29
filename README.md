# X Bookmark Inbox

Bookmark a post privately on X and read it later in Notion. A Cloudflare Worker checks for new bookmarks four times a day. Likes and replies do not trigger imports.

To run your own, start with [Set up your own copy](#set-up-your-own-copy).

## How it works

~~~mermaid
flowchart LR
  GH[GitHub Actions] -->|tests and deploys| W[Cloudflare Worker]
  C[Schedule or Sync button] -->|starts a sync| W
  X[X API] -->|bookmarks, media links, threads| W
  W <-->|encrypted tokens and progress| D[(D1 database)]
  W <-->|post text in, title out| AI[Workers AI]
  W -->|creates pages| N[Notion database]
~~~

## Using the reading list

| Task | Where to look |
| --- | --- |
| Find new posts | Open **Inbox**. Mark a post **Read** to clear it from this view. |
| Revisit a favorite | Check **Star**, then open **Starred**. |
| Browse everything | **Reading list** includes new and historical posts. **Gallery** shows covers and **By topic** groups posts by tag. |
| Check the latest sync | Open the Worker homepage, enter `ADMIN_KEY` and select **Status**. This reads the stored result without starting a sync. |

**Schedule** — midnight, 6 AM, noon and 6 PM IST (Asia/Kolkata). Cloudflare runs the UTC cron `30 0,6,12,18 * * *` defined in [wrangler.jsonc](wrangler.jsonc). Scheduled runs need neither the admin key nor a running GitHub Actions job.

### What gets saved

- **New bookmarks** arrive unread. The Worker checks **Post ID** before creating a page. Removing a bookmark on X leaves the Notion page intact.
- **Titles and text** — Workers AI generates an English headline from the post, available alt text and a sample of follow-ups. The page body keeps the original text. A short excerpt or media label serves as a fallback title.
- **Media** — photos and video previews link to X-hosted files. These links may expire. The first image becomes the cover.
- **Threads** — when the promotional budget permits, the Worker looks up authors and follows reply links in up to three archive search pages of 20 posts each. Missing replies, inaccessible posts and API limits can leave gaps.
- **History** — when the scan finds no new posts, the Worker can import up to 13 older bookmarks per run and 50 per IST calendar day. These appear in the same list, marked **Read** and **Historical**. The daily limit is a ceiling, not a target.

## X credits and spending

**Regular bookmark reads and media can use paid X credits.** The Worker checks the promotional balance after scanning for new bookmarks. Regular sync continues when promotional features stop, subject to available X credits.

History import, author lookups and thread searches are **off by default**. [Step 5](#5-create-your-repository) explains how to turn them on if you have free X credits. They stop at the `PROMO_END` time you choose. Until then the Worker checks `free_balance` and skips optional work when that value is unavailable or a request would dip into the **USD 0.50 reserve**.

| Optional work, when turned on | Default budget across runs (USD) |
| --- | ---: |
| Historical bookmark reads | 2.00 |
| Historical media | 3.00 |
| Author lookups | 3.00 |
| Thread searches | 5.00 |
| **Total** | **13.00** |

[worker.mjs](worker.mjs) tracks estimates in thousandths of a dollar in D1. The budgets do not reset daily. The Worker does not try to spend the entire grant before expiry. Estimates cannot guarantee a particular bill or prevent all paid usage.

Check **X Developer Console → Billing → Credits** for live balances, expiry and spending controls. A low-balance alert does not stop requests. Check Workers AI usage separately.

## Change and deploy

1. Edit on a branch and open a pull request against `main`. [Offline checks](.github/workflows/test.yml) run on pushes and PRs using fake API responses and a Wrangler dry run with dummy identifiers.
2. Merge after checks pass. [Test and deploy Worker](.github/workflows/deploy.yml) verifies the pushed commit matches a merged PR into `main`. Direct pushes skip automatic deployment. Their changes can still ship with a later merge or manual run. Anyone with write access can edit this workflow, so it provides less protection than an enforced branch rule.
3. The deploy job runs one at a time and selects the newest eligible merge it can find. It tests that revision, runs `configure.mjs`, installs pinned Wrangler, validates the bundle, deploys and checks the homepage. A failed GitHub lookup stops deployment.
4. Check the [deployment run](../../actions/workflows/deploy.yml) for the selected commit and Worker version. Compare it with **Cloudflare → Deployments**. A passing homepage check confirms reachability. Verify the next sync separately in **Cron events**, **Status** and Notion.

**Rollback** — merge a PR that reverts the change. Rerunning an older workflow can select a newer merge. Dashboard edits can be overwritten by the next deployment.

**Emergency deployment** — choose **Actions → Test and deploy Worker → Run workflow → main**. This tests and deploys current `main`, including direct pushes, bypassing the merged-PR check. Avoid overlapping it with another merge.

### Deployment settings

| GitHub Actions repository secret | Purpose |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Target Cloudflare account |
| `CLOUDFLARE_API_TOKEN` | Individual Workers Editor for this Worker |
| `WORKER_ORIGIN` | Production HTTPS origin without a trailing slash |
| `NOTION_SOURCE_ID` | Hyphenated Notion data source UUID, distinct from the database page ID |
| `D1_DATABASE_ID` | UUID of the `x-bookmark-state` database. Not needed if you commit the ID to [wrangler.jsonc](wrangler.jsonc). |

| GitHub Actions repository variable (optional) | Purpose |
| --- | --- |
| `PROMO_END` | UTC time such as `2030-01-31T00:00:00Z`. Turns on the [optional X features](#x-credits-and-spending) until then. If unset, the `promoEnd` date in `worker.mjs` applies. |
| `DEPLOY_ENABLED` | Set to `true` to deploy from a repository marked as a template, such as this one. Other repositories ignore it. |

`configure.mjs` writes these settings to `worker.local.mjs` and `wrangler.local.jsonc` during deployment. Git ignores both files, so your settings stay out of the source, even in a public repository. Workflow logs in a public repository are also public. GitHub masks secrets in them, but not variables. Keep the five [runtime secrets](#runtime-secrets) in Cloudflare.

## Run the offline checks

Use Node.js 22.13 or newer. CI uses Node.js 24. No package installation or API credentials are needed.

~~~sh
node --check worker.mjs
node --check configure.mjs
node test.mjs
~~~

The tests use fake API responses and in-memory state. They cover sign-in, encryption, locking, historical import, baseline creation, checkpoint recovery, pagination, duplicate detection, AI title separation, tags, media and thread formatting. GitHub Actions runs them on every push and pull request. Live OAuth, billing and scheduling require a separate integration check.

To update Wrangler, run `npm install --save-dev --save-exact wrangler@VERSION` with the desired version and commit both package files.

## Set up your own copy

Follow the steps in order. Some values only exist after an earlier step. Menu names can change, so look for the closest match.

You need:

- Accounts on GitHub, Cloudflare, Notion and the [X Developer Console](https://console.x.com). Create the X app with the same X account whose bookmarks you want, because X charges less for reading your own data through your own app.
- X API credits. See [running costs](#running-costs) first.

**Already have a deployment?** Keep its D1 database and original `VAULT_KEY`. Replacing the key makes stored tokens and checkpoints unreadable. Never run two scheduled copies against the same Notion database.

**Moving a deployment to another repository?** Skip steps 1 to 4 and 7. The Worker, its runtime secrets and D1 stay as they are, so you do not reconnect X. Add the repository secrets and variables to the new repository, using the same values and the same `PROMO_END` if history import is on. Disable **Test and deploy Worker** in the old repository under **Actions**, so only one repository deploys. Then [deploy](#6-deploy-for-the-first-time) from the new one.

### 1. Create the Notion database

1. Create a database with these exact property names and types. Names are case-sensitive.

   | Property | Type |
   | --- | --- |
   | Post | Title |
   | Source | URL |
   | Author | Text |
   | Post ID | Text |
   | Topics | Multi-select |
   | Published | Date |
   | Read, Star, Historical | Checkbox, one property each |
   | Media | Files and media |
   | Saved | Created time |
   | Notes (optional) | Text |

   The Worker does not use **Saved** or **Notes**, but the Reading list view sorts by **Saved**.

2. Add these options to **Topics**: Product, Productivity, Psychology, Resources, Technology, Finance, Agriculture, Health, Tools, Books and Travel.
3. Create an internal integration in Notion's [integration settings](https://www.notion.so/my-integrations) with **Read content** and **Insert content** access. Save its token as `NOTION_TOKEN`.
4. Open the database page, select **••• → Connections** and add the integration. Connect it only to this database.
5. In the database settings, open **Manage data sources** and select **Copy data source ID**. Save it as `NOTION_SOURCE_ID`. It needs hyphens, like `00000000-0000-0000-0000-000000000000`, and can differ from the ID in the page URL.

### 2. Create the Worker and database on Cloudflare

1. Create a Worker named exactly **x-bookmark-inbox** from the Hello World template and deploy it. The first real deployment replaces its code.
2. Turn on its **workers.dev** address. Save it as `WORKER_ORIGIN`, for example `https://x-bookmark-inbox.your-subdomain.workers.dev`, without a trailing slash.
3. Create a D1 database named **x-bookmark-state** and copy its database ID as `D1_DATABASE_ID`. Tables and bindings need no manual setup. The Worker creates its table, and the deployment connects D1 and Workers AI.
4. Copy your Cloudflare account ID as `CLOUDFLARE_ACCOUNT_ID`.
5. Under **Manage Account → Account API Tokens**, create a token limited to this one Worker with the **Editor** role. Save it as `CLOUDFLARE_API_TOKEN`. The Worker must exist before you can select it.

Keep the Worker name. Your own subdomain already makes the address unique. A different name or a custom domain also needs changes in `wrangler.jsonc`, `configure.mjs` and `.github/workflows/test.yml`.

### 3. Create the X app

1. Create an app in the X Developer Console and set up OAuth 2.0 user authentication as a **Web App, Automated App or Bot**. This type is a confidential client and has a client secret.
2. Set the website to `WORKER_ORIGIN` and the callback URL to the same address followed by `/callback`. It must match exactly.
3. Read access is enough. The Worker requests the scopes `tweet.read`, `users.read`, `bookmark.read` and `offline.access`.
4. Save the OAuth 2.0 client ID and client secret as `X_CLIENT_ID` and `X_CLIENT_SECRET`. The secret may be shown only once.
5. Add credits, then review the spending limit and auto-recharge settings.

### 4. Add the runtime secrets

Add these five values to the Worker under **Settings → Variables and Secrets**, with type **Secret**. Do this before deploying. Keep them out of GitHub, source control and logs.

<a id="runtime-secrets"></a>

| Secret | Purpose |
| --- | --- |
| `X_CLIENT_ID` and `X_CLIENT_SECRET` | X OAuth 2.0 client credentials |
| `NOTION_TOKEN` | Internal integration token |
| `ADMIN_KEY` | Worker form password for Status, Sync, connecting X and checkpoint reset |
| `VAULT_KEY` | Stable key material for encrypted D1 state |

`ADMIN_KEY` and `VAULT_KEY` must be different random values of at least 32 characters. Use a password manager, or run this once for each:

~~~sh
openssl rand -base64 32
~~~

Store both in a password manager. Cloudflare does not show saved secrets again.

The deployment only checks `ADMIN_KEY`, `VAULT_KEY` and `WORKER_ORIGIN`. If one is missing or invalid, the homepage answers 403 and the run is marked as failed. A wrong `NOTION_TOKEN`, `X_CLIENT_ID` or `X_CLIENT_SECRET` still deploys and only fails when you connect in step 7.

### 5. Create your repository

You can do this step in the browser.

1. On this repository's GitHub page, select **Use this template → Create a new repository**. Private or public both work, because your settings stay in repository secrets. Do not fork it, because forks start with GitHub Actions turned off.
2. In your new repository, add the five [repository secrets](#deployment-settings) under **Settings → Secrets and variables → Actions**.
3. Leave the placeholders in `worker.mjs` and `wrangler.jsonc` alone. The workflow fills them in from your repository secrets.
4. **Only if you have free X credits**, turn on history import, author names and thread lookup before the first deployment. They are off by default and only run while X reports a free credit balance above USD 0.50.
   - On the **Variables** tab of the same settings page, add `PROMO_END` with a UTC time before your credits expire, for example `2030-01-31T00:00:00Z`.
   - In `worker.mjs`, set `caps` to the most each feature may use, in thousandths of a dollar, so `2000` is USD 2. Keep the total below your grant.

   New X accounts may qualify for [free credits](https://docs.x.com/x-api/getting-started/free-credits). With these features off, new bookmarks still sync, authors appear as an X user ID and older bookmarks are not imported.

### 6. Deploy for the first time

Commits made straight to `main` are tested but **not deployed**, because only merged pull requests deploy automatically. The "Not deployed" warning is expected.

1. Open **Actions → Test and deploy Worker → Run workflow** and choose `main`. The button only appears when `main` is the default branch.
2. Wait for every step to pass. Later changes deploy when you [merge a pull request](#change-and-deploy).

### 7. Connect and test

1. Open `WORKER_ORIGIN` in a browser, enter `ADMIN_KEY` and select **Check Notion and connect X**. This checks the Notion properties first.
2. Authorize the X account whose bookmarks you want. Wait for the "Connected" message.
3. Return to the homepage and select **Sync**. The first sync only records your latest bookmarks as a starting point. **It imports nothing.**
4. Continue with the [final checks](#9-final-checks).

| Message during setup | What to check |
| --- | --- |
| Check Worker settings. | `ADMIN_KEY` or `VAULT_KEY` is missing or shorter than 32 characters, or `WORKER_ORIGIN` does not match the address you opened |
| Denied | The admin key is wrong |
| Check Notion property … | That property is missing, misspelled or the wrong type |
| api.notion.com HTTP 401 | `NOTION_TOKEN` is wrong |
| api.notion.com HTTP 404 | `NOTION_SOURCE_ID` is wrong, or the integration is not connected to the database |
| Restart sign-in. | The sign-in took over 10 minutes or finished in another browser. Start again from the homepage |
| api.x.com HTTP 400 or 401 | The X client ID, client secret or callback URL is wrong |

### 8. Create the Notion views

| View | Settings |
| --- | --- |
| Reading list | List sorted by **Saved**, newest first |
| Inbox | **Read** is unchecked |
| Starred | **Star** is checked |
| Gallery | Gallery layout using the page cover as the preview |
| By topic | Grouped by **Topics** |

### 9. Final checks

- [ ] **New bookmark** — bookmark a post on X and select **Sync**. Status shows "Saved 1 new posts" and the page appears in Notion, unread, with its text and source link.
- [ ] **No duplicates** — select **Sync** again without bookmarking anything. Status shows "Saved 0 new posts" and Notion still has one page for that post.
- [ ] **Removal** — remove the bookmark on X and sync again. The Notion page stays.
- [ ] **Scheduled sync** — after the next scheduled time, Status shows a newer time without you selecting Sync. Status times are in UTC.
- [ ] **Spending** — a day later, check X credits and Workers AI usage against [running costs](#running-costs).

### Running costs

Estimates from December 2026 list prices. Check [X pricing](https://docs.x.com/x-api/getting-started/pricing) and [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) for current rates.

| Service | What uses it | Estimate |
| --- | --- | --- |
| X, required | Up to 10 posts per sync, four syncs a day | For 1,200 post reads over 30 days before deduplication, estimate USD 1.20 at the owned-read rate (USD 0.001 each) or USD 6 at the standard rate (USD 0.005 each). |
| X, extra reads | Media attached to those posts, and up to three pages when bookmarks moved or were removed | Each distinct media object returned in `includes` costs USD 0.005 in addition to the post read. Extra pages also incur post and media charges. |
| X, optional | History, author names and threads | Limited by `caps`, and only with a free balance. X lists USD 0.01 per author lookup. |
| Workers AI | One title per saved post | Usually under 100 neurons each. 10,000 a day are free. If the model is unavailable on your plan, a text excerpt becomes the title. |
| Cloudflare Workers and D1 | Four short runs a day | Small. Check the limits of your plan. |
| Notion and GitHub | Pages, tests and deployments | No extra charge from this project within your plan's limits. |

[X generally charges once per resource per UTC day](https://docs.x.com/x-api/getting-started/pricing#deduplication). The window resets at midnight UTC (5:30 AM IST). Deduplication is best effort, so repeated reads can occasionally incur another charge. Set a spending limit in the X Developer Console.

### Privacy and stored data

| Place | What it holds |
| --- | --- |
| Notion | Saved posts: text, author, links, topics, media links and thread replies |
| D1 | X access tokens, IDs of recent bookmarks, the last status, budget totals and older posts waiting for import. Encrypted with `VAULT_KEY`, except a lock timestamp and entry names. |
| Worker secrets | The five [runtime secrets](#runtime-secrets) |
| Cloudflare logs | Counts, error codes and the IDs of posts saved as links only. No post text or tokens. |
| Workers AI | Receives post text, image descriptions and some thread replies to write a title |
| GitHub | Code, the five deployment secrets and any optional variables. No bookmarks. |

Photos and videos stay on X and are linked, not copied. Anyone with access to the Notion database can read the saved posts. To remove everything, delete the Worker, the D1 database and the Notion pages, then revoke the app in your X account settings.

### Adjust it for your account

- **Optional features** — set the `PROMO_END` variable and change `caps` in [worker.mjs](worker.mjs) as described in [step 5](#5-create-your-repository). Without the variable, `promoEnd` in `worker.mjs` applies. Its default is in the past, which keeps them off. A changed variable takes effect at the next deployment. Before running the sync simulations with fixed values, the tests check the actual settings. Use a valid timestamp for `promoEnd` and a non-negative safe integer in thousandths of a dollar for each budget (`history`, `media`, `authors`, `threads`). Past dates and zero budgets are valid.
- **Schedule** — edit `crons` in [wrangler.jsonc](wrangler.jsonc). Times are in UTC. More runs mean more X charges.
- **Time zone** — the daily history limit resets at midnight IST. The offset is `19800000` milliseconds in `worker.mjs`, used twice.
- **Pausing** — remove the cron from the configuration as well as any active trigger in Cloudflare.

Invocation logs stay off because OAuth callback URLs can include sign-in codes.

## Troubleshooting

- **Sync busy or skipped** — another run holds the lock. Keep the page open during a manual sync. Interrupted work can hold the lock for up to 15 minutes. Check **Status** before retrying.
- **Missing admin key** — scheduled imports continue. Check the password manager for the original key. Cloudflare hides saved secret values. Keep the existing encryption key intact.
- **Missing bookmarks** — a normal scan reads one page of up to 10 posts. Moved or removed bookmarks can increase this to three pages. Up to 12 new candidates are processed per run. Re-saving a full page in exactly the old order can hide a new post below it. Posts below the last known bookmark may also be treated as older history.
- **Incomplete X response** — inaccessible or deleted posts may be skipped. Other incomplete scans can stop the sync. A flagged incomplete history page waits until the next IST day before retrying.
- **Notion rejects a post** — the Worker can retry without images, then fall back to a link-only page. If that fails, check the integration’s access and database schema.
- **Authentication errors** — check the OAuth app settings and reconnect the same X account. Keep callback URLs, D1 dumps and secrets out of logs and issues.

**Checkpoint reset is a last resort.** If there is no overlap with recent bookmarks, check for removals or a backlog beyond the 30-post scan window. Save missed posts manually before using **Reset checkpoint** with the confirmation box. The next run establishes a fresh baseline and skips the unsaved backlog.

## License

[MIT](LICENSE)
