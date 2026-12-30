# X Bookmark 2 Notion

Bookmark a post privately on X and read it later in Notion. A Cloudflare Worker runs every three hours and saves up to 14 posts each time: new bookmarks first, then older ones until all are imported. Likes and replies do not trigger imports.

To run your own, start with [Set up your own copy](#set-up-your-own-copy).

## How it works

~~~mermaid
flowchart LR
  GH[GitHub Actions] -->|deploys main| W[Cloudflare Worker]
  C[Schedule or Sync button] -->|starts a sync| W
  X[X API] -->|bookmarks, authors, media links, threads| W
  W <-->|encrypted tokens, waiting posts and progress| D[(D1 database)]
  W <-->|post text in, title out| AI[Workers AI]
  W <-->|duplicate checks, new pages| N[Notion database]
~~~

## Using the reading list

| Task | Where to look |
| --- | --- |
| Find new posts | Open **Inbox**. Mark a post **Read** to clear it from this view. |
| Revisit a favorite | Check **Star**, then open **Starred**. |
| Browse everything | **Reading list** includes new and historical posts. **Gallery** shows covers and **By topic** groups posts by tag. |
| Check the latest sync | Open the Worker homepage, enter `ADMIN_KEY` and select **Status**. This reads the stored result without starting a sync. |

**Schedule** — every three hours, on the hour, starting at 00:00 UTC (5:30 AM IST). For a new bookmark right away, select **Sync** on the Worker homepage. A run takes up to about a minute. The schedule is in [wrangler.jsonc](wrangler.jsonc). Scheduled runs need neither the admin key nor a running GitHub Actions job.

### What gets saved

- **New bookmarks** arrive unread. The Worker looks up each **Post ID** in Notion first and skips posts that already have a page. Removing a bookmark on X leaves the Notion page intact.
- **Titles and text** — Workers AI generates an English headline from the post, available alt text and a sample of follow-ups. The page body keeps the original text. A short excerpt or media label serves as a fallback title, so some posts in other languages keep their original wording. You can edit any title in Notion. Later runs do not change saved pages.
- **Media** — photos and video previews link to X-hosted files. These links may expire. The first image becomes the cover. Media in thread replies is not included.
- **Authors and threads** — the Worker looks up each author's name and searches for the author's own posts in the same conversation. One search returns up to 100. Those that connect to the bookmarked post, earlier or later, are added as text with a link. A Notion page is created with at most 100 blocks, so a very long thread is cut off. Missing replies, inaccessible posts and API limits can leave gaps.
- **Topics** — assigned by matching English keywords in the post and its thread, without AI. A post can get several topics or none.
- **Older bookmarks** — each run saves up to 14 posts. New bookmarks go first and older ones fill the rest, newest first. With 5 new bookmarks, the run adds up to 9 older ones. They appear in the same list, marked **Read** and **Historical**, so they stay out of **Inbox**. This continues until X returns no more.

If more than 14 new bookmarks are waiting, the rest carry over to the next run. A run looks for new bookmarks among your latest 60. If you add more than 60 between two runs, the ones beyond that are still saved, but as older bookmarks marked **Read** and **Historical**.

### Why 14 posts per run

The Worker is sized for the Cloudflare Workers Free plan. These [limits](https://developers.cloudflare.com/workers/platform/limits/) decide the size of a run:

| Free plan limit | Effect |
| --- | --- |
| 50 outside calls per run | A post usually takes two or three: finding its thread, unless the post has no replies, writing a title and saving to Notion. The Worker counts all of them toward the limit. Reading bookmarks takes a few more. Posts that need retries take up to five. A run saves fewer when posts need retries or when it reads many pages of bookmarks. |
| 10 ms of computing time per run | A full run uses about 100 ms. Cloudflare tolerates some overruns, but can stop a Worker that exceeds the limit regularly. Small runs lower that risk. If a run is stopped, a later one continues. |
| 10,000 Workers AI neurons per day | Enough for roughly 300 titles. After that, posts get a [fallback title](#what-gets-saved) until the allowance resets at midnight UTC. |

## X credits and spending

**Everything the Worker reads from X uses your X credits, and the Worker sets no spending limit of its own.** Set a spending limit under **X Developer Console → Billing → Credits**. A low-balance alert does not stop requests. When credits run out, runs fail with an `api.x.com` error in **Status** and continue where they stopped once you add credits.

The import of older bookmarks is the largest cost, and it happens once. See [running costs](#running-costs).

## Change and deploy

1. Edit on a branch and open a pull request against `main`. [Offline checks](.github/workflows/test.yml) run with fake API responses and a Wrangler dry run with dummy identifiers.
2. Merge after checks pass. [Deploy Worker](.github/workflows/deploy.yml) deploys every push to `main` and checks the homepage, retrying for about 30 seconds while the new version takes over. To retry the whole deployment, choose **Actions → Deploy Worker → Run workflow → main**.
3. Check the next sync in **Status** and Notion. A passing homepage check only confirms that the Worker responds.

**Protect `main`** — the workflow relies on a branch rule to keep untested code out. Under **Settings → Branches**, require a pull request and the `test` status check for `main`, and turn off bypassing.

**Rollback** — merge a pull request that reverts the change. Each deployment overwrites code and schedule edits made in the Cloudflare dashboard. It keeps variables and secrets.

### Deployment settings

| GitHub Actions repository secret | Purpose |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Target Cloudflare account |
| `CLOUDFLARE_API_TOKEN` | Individual Workers Editor for this Worker |
| `WORKER_ORIGIN` | Production HTTPS origin without a trailing slash |
| `NOTION_SOURCE_ID` | Hyphenated Notion data source UUID, distinct from the database page ID |
| `D1_DATABASE_ID` | UUID of the `x-bookmark-state` database. Not needed if you commit the ID to [wrangler.jsonc](wrangler.jsonc). |

`configure.mjs` writes these settings to `worker.local.mjs` and `wrangler.local.jsonc` during deployment. Git ignores both files, so your settings stay out of the source, even in a public repository. Workflow logs in a public repository are also public. GitHub masks secrets in them. Keep the five [runtime secrets](#runtime-secrets) in Cloudflare.

## Run the offline checks

Use Node.js 22.13 or newer. CI uses Node.js 24. No package installation or API credentials are needed.

~~~sh
node --check worker.mjs
node --check configure.mjs
node test.mjs
~~~

The tests use fake API responses and in-memory state. They cover sign-in, encryption, locking, new and older bookmarks, the call limit of the Workers Free plan, recovery after interruptions, rejected posts, duplicate detection, titles, topics, media, threads and filling in the deployment settings. GitHub Actions runs them on every push and pull request. Live OAuth, billing and scheduling require a separate integration check.

Dependabot checks monthly and opens one pull request for Wrangler and one for all GitHub Actions when they have updates. Merging one redeploys the Worker. In a fork, turn on Dependabot version updates first under **Settings → Advanced Security**. To update Wrangler yourself, run `npm install --save-dev --save-exact wrangler@VERSION` with the desired version and commit both package files.

## Set up your own copy

Follow the steps in order. Some values only exist after an earlier step. Menu names can change, so look for the closest match.

You need:

- Accounts on GitHub, Cloudflare, Notion and the [X Developer Console](https://console.x.com). Create the X app with the same X account whose bookmarks you want, because X charges less for reading your own data through your own app.
- X API credits. See [running costs](#running-costs) first.

**Already have a deployment?** Keep its D1 database and original `VAULT_KEY`. Replacing the key makes stored tokens and checkpoints unreadable. Never run two scheduled copies against the same Notion database.

**Moving a deployment to another repository?** Skip steps 1 to 4 and 7. The Worker, its runtime secrets and D1 stay as they are, so you do not reconnect X. Add the same repository secrets to the new repository. Disable the deployment workflow in the old repository under **Actions**, so only one repository deploys. Then [deploy](#6-deploy-for-the-first-time) from the new one.

**Does your existing Worker have another name?** The deployment only accepts `x-bookmark-2-notion`. Rename the Worker in Cloudflare before you deploy. Do not create a second Worker, because the existing one holds your runtime secrets. Renaming changes its address, so update `WORKER_ORIGIN` and the website and callback URL of your X app too. The homepage answers "Check Worker settings." until the deployment finishes.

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

1. Create a Worker named exactly **x-bookmark-2-notion** from the Hello World template and deploy it. The first real deployment replaces its code.
2. Turn on its **workers.dev** address. Save it as `WORKER_ORIGIN`, for example `https://x-bookmark-2-notion.your-subdomain.workers.dev`, without a trailing slash.
3. Create a D1 database named **x-bookmark-state** and copy its database ID as `D1_DATABASE_ID`. Tables and bindings need no manual setup. The Worker creates its table, and the deployment connects D1 and Workers AI.
4. Copy your Cloudflare account ID as `CLOUDFLARE_ACCOUNT_ID`.
5. Under **Manage Account → Account API Tokens**, create a token limited to this one Worker with the **Editor** role. Save it as `CLOUDFLARE_API_TOKEN`. The Worker must exist before you can select it.

Keep the Worker name. Your own subdomain already makes the address unique. A different name or a custom domain also needs changes in `wrangler.jsonc`, `configure.mjs`, `test.mjs` and `.github/workflows/test.yml`.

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
| `ADMIN_KEY` | Worker form password for Status, Sync, connecting X and checking all bookmarks again |
| `VAULT_KEY` | Stable key material for encrypted D1 state |

`ADMIN_KEY` and `VAULT_KEY` must be different random values of at least 32 characters. Use a password manager, or run this once for each:

~~~sh
openssl rand -base64 32
~~~

Store both in a password manager. Cloudflare does not show saved secrets again.

The deployment stops early if `WORKER_ORIGIN`, `NOTION_SOURCE_ID` or `D1_DATABASE_ID` is missing or has the wrong format. After deploying, it opens the homepage and marks the run as failed if `ADMIN_KEY` or `VAULT_KEY` is missing or too short, or if `WORKER_ORIGIN` is not the Worker's address. It cannot tell whether `NOTION_TOKEN`, `NOTION_SOURCE_ID`, `X_CLIENT_ID` and `X_CLIENT_SECRET` are correct. Those errors only show when you connect in step 7.

### 5. Create your repository

You can do this step in the browser.

1. On this repository's GitHub page, select **Fork → Create fork**. Your fork is public, but your settings stay in repository secrets.
2. Open the **Actions** tab of your fork and turn on workflows. GitHub turns them off in new forks.
3. In your fork, add the five [repository secrets](#deployment-settings) under **Settings → Secrets and variables → Actions**.
4. Leave the placeholders in `worker.mjs` and `wrangler.jsonc` alone. The workflow fills them in from your repository secrets.
5. [Protect `main`](#change-and-deploy), because every push to it deploys.

When you open a pull request later, GitHub may suggest this original repository as the target. Choose your own fork instead.

### 6. Deploy for the first time

1. Open **Actions → Deploy Worker → Run workflow** and choose `main`. The button only appears when `main` is the default branch.
2. Wait for every step to pass. Later changes deploy when you [merge a pull request](#change-and-deploy).

### 7. Connect and test

1. Open `WORKER_ORIGIN` in a browser, enter `ADMIN_KEY` and select **Check Notion and connect X**. This checks the Notion properties first.
2. Authorize the X account whose bookmarks you want. Wait for the "Connected" message.
3. Return to the homepage and select **Sync**. It takes up to about a minute and saves up to 14 posts, starting with your latest bookmarks. If the schedule gets there first, you may see "Sync busy" or find posts already saved. Everything bookmarked before the first sync counts as older, so it is marked **Read** and **Historical**. Select **Sync** again to continue, or leave the rest to the schedule.
4. Continue with the [final checks](#9-final-checks).

| Message during setup | What to check |
| --- | --- |
| Check Worker settings. | `ADMIN_KEY` or `VAULT_KEY` is missing or shorter than 32 characters, or `WORKER_ORIGIN` does not match the address you opened |
| Denied | The admin key is wrong |
| Check Notion property … | That property is missing, misspelled or the wrong type |
| api.notion.com HTTP 401 | `NOTION_TOKEN` is wrong |
| api.notion.com HTTP 404 | `NOTION_SOURCE_ID` is wrong, or the integration is not connected to the database |
| Restart sign-in. | The sign-in was declined, took over 10 minutes, finished in another browser or was replaced by a newer one. Start again from the homepage |
| Connect X first. | No X account is connected yet. Select **Check Notion and connect X** |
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

- [ ] **New bookmark** — bookmark a post on X and select **Sync**. Status counts it as a new post and the page appears in Notion, unread, with its text and source link.
- [ ] **No duplicates** — select **Sync** again without bookmarking anything. Status shows "Saved 0 new posts" and Notion still has one page for that post.
- [ ] **Removal** — remove the bookmark on X and sync again. The Notion page stays.
- [ ] **Older bookmarks** — after each scheduled run, up to 14 more posts appear in **Reading list**. When all are in, Status shows "Everything is imported."
- [ ] **Scheduled sync** — after the next scheduled time, Status shows a newer time without you selecting Sync. Status times are in UTC.
- [ ] **Spending** — a day later, check X credits and Workers AI usage against [running costs](#running-costs).

### Running costs

Estimates from December 2026 list prices. Check [X pricing](https://docs.x.com/x-api/getting-started/pricing) and [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) for current rates.

| Service | What uses it | Estimate |
| --- | --- | --- |
| X, checking | Your latest 10 bookmarks and their media, every three hours | About USD 1 to 3 per 30 days, if X charges once a day for a post it returns again. If it charged for every check, about USD 0.10 to 0.50 a day. |
| X, each saved post | The post (USD 0.001 to 0.005), its author (USD 0.01), each photo or video (USD 0.005) and each post its thread search returns (USD 0.005), even if it is not added to the page | Usually USD 0.02 to 0.05. A thread of 100 posts can cost USD 0.50. |
| X, older bookmarks | One time, at the rate for saved posts | For 800 bookmarks, about USD 16 to 40 within about a week. |
| Workers AI | One title per saved post | Up to about 35 neurons each. 10,000 a day are free. The Workers Paid plan bills any use above that. If the model is unavailable on your plan, posts get a fallback title. |
| Cloudflare Workers and D1 | 8 short runs a day | [Designed for the Free plan](#why-14-posts-per-run). |
| Notion and GitHub | Pages, tests and deployments | No extra charge from this project within your plan's limits. |

[X generally charges once per resource per UTC day](https://docs.x.com/x-api/getting-started/pricing#deduplication). The window resets at midnight UTC (5:30 AM IST). Deduplication is best effort, so repeated reads can occasionally incur another charge. Set a spending limit in the X Developer Console.

### Privacy and stored data

| Place | What it holds |
| --- | --- |
| Notion | Saved posts: text, author, links, topics, media links and thread replies |
| D1 | X access and refresh tokens, your X user ID, data for the latest sign-in attempt, IDs of up to 100 recent bookmarks, import progress, the last status and posts waiting to be saved. Encrypted with `VAULT_KEY`, except a lock timestamp and entry names. |
| Worker secrets | The five [runtime secrets](#runtime-secrets) |
| Cloudflare logs | Counts, short notes such as "Skipped thread", error codes and the IDs of posts saved as links only. No post text or tokens. |
| Workers AI | Receives the start of the post text, image descriptions and up to 12 shortened thread posts to write a title |
| GitHub | Code and the five deployment secrets. No bookmarks. |

Photos and videos stay on X and are linked, not copied. Anyone with access to the Notion database can read the saved posts. To remove everything, delete the Worker, the D1 database and the Notion pages, then revoke the app in your X account settings.

### Adjust it for your account

- **Schedule** — edit `crons` in [wrangler.jsonc](wrangler.jsonc). Times are in UTC. More runs import older bookmarks sooner and spend X credits faster. The default imports up to 112 posts a day. An hourly schedule, such as `30 * * * *`, imports up to 336. Going faster than that while many older bookmarks are waiting can use up the free Workers AI allowance, and the remaining posts of that day get a text excerpt as their title.
- **Posts per run** — change `RUN_POSTS` in [worker.mjs](worker.mjs). Lower it if Cloudflare stops runs for using too much computing time. To raise it, you need the Workers Paid plan. Raise `RUN_CALLS` as well, allowing five calls per post, plus 20.
- **Pausing** — set `crons` to `[]` in [wrangler.jsonc](wrangler.jsonc) and deploy. This removes the active trigger. Deleting the setting instead leaves the trigger running. **Sync** on the homepage still works.

Invocation logs stay off because OAuth callback URLs can include sign-in codes.

## Troubleshooting

- **Sync busy** — another run is still working. Keep the page open during a manual sync. Interrupted work can hold the lock for up to 15 minutes. Check **Status** before retrying.
- **Missing admin key** — scheduled imports continue. Check the password manager for the original key. Cloudflare hides saved secret values. Keep the existing encryption key intact.
- **Missing bookmarks** — select **Check all bookmarks again** on the Worker homepage. The next runs go through your whole list and save what is missing in Notion, marked **Historical**. Saved posts are skipped, but reading the list uses X credits. The Worker also does this by itself if it does not recognize any of your latest 60 bookmarks. X decides how far back the list goes. Developers report a limit of about 800 bookmarks, sometimes fewer.
- **Status is stuck on an old time** — Cloudflare may be stopping runs before they finish. Look for CPU limit errors in the Worker's **Cron events** and logs, then lower the number of [posts per run](#adjust-it-for-your-account). Saved posts are not repeated.
- **Older bookmarks paused** — X or Notion returned an error. New bookmarks still sync and the import tries again in the next run.
- **Incomplete X response** — inaccessible or deleted posts may be skipped. Other incomplete responses stop the run, or pause only the older bookmarks if they came from that part. A later run tries again.
- **Notion rejects a post** — the Worker retries without images if the post has any, then saves a link-only page. If that fails too, the run stops with an `api.notion.com` error and later runs try the same post again. Check the integration’s access and database schema.
- **Authentication errors** — check the OAuth app settings and reconnect the same X account. Keep callback URLs, D1 dumps and secrets out of logs and issues.

## License

[MIT](LICENSE)
