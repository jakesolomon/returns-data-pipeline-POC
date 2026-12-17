# Returns data pipeline POC

A Shopify app that exports a store's orders and returns, customer notes
included, to S3 as clean, analysis-ready data.

The notes matter because reason codes alone can mislead. A customer might pick
"changed my mind" and then write that the board felt a size too small. This
project seeds a dev store with returns like that, so any analysis of the export
can be checked against known patterns.

## Status

- **Built:** scripts that seed a dev store with products, orders and returns, an
  [export](#export) of that data to S3, and a short summary of the saved file on
  the app's home page.
- **Not built yet:** analysis of the exported data beyond that summary.

## Setup

### Shopify account and store

You need a Shopify account with access to the
[Dev Dashboard](https://dev.shopify.com/dashboard/), and
[permission to develop apps](https://shopify.dev/docs/apps/build/dev-dashboard/user-permissions)
in your organization.

1. Install the [Shopify CLI](https://shopify.dev/docs/api/shopify-cli) globally.
2. Create a [dev store](https://shopify.dev/docs/apps/build/stores/development-stores)
   without demo data. It must use USD, which the seed scripts require:

   ```shell
   shopify store create dev --country US --no-demo-data
   ```

### App

You need Node.js 22.20 or later in the 22.x line, or 24.5 or later.

1. Install dependencies:

   ```shell
   npm install
   ```

2. `shopify.app.toml` points to this project's own Shopify app. If you don't
   have access to it, link the project to an app of yours, or create one when
   prompted:

   ```shell
   npm run config:link
   ```

   Linking can rewrite `shopify.app.toml`, so check that the access scopes are
   still there afterwards.

3. Turn on protected customer data access, which the app needs to read orders
   and returns. In the Dev Dashboard, open the app and go to **Settings** >
   **Access requests** > **Protected customer data** > **Manage**. A dev store
   doesn't need an app review.

4. In the same **Access requests** settings, enable bulk queries, which the
   export uses. Shopify turns this off again after 31 days without one.

5. Start the app, then press `P` to open it and install it on your dev store:

   ```shell
   npm run dev
   ```

During development, the app runs on your local dev server. Shopify shows it in a
frame inside the store admin, and a temporary tunnel connects the two by giving
your laptop a public web address.

The Shopify CLI supplies Shopify's environment variables and prepares the local
SQLite database, which stores sessions and a record of each saved export. The
only variables you set yourself are the ones for the [S3 bucket](#s3-bucket).

If you see `The table main.Session does not exist`, run `npm run setup`.

If the app page fails to connect, the tunnel's address may not be live yet, even
if the CLI says the app is ready. This usually takes a few seconds but can take
several minutes. Wait and refresh before restarting, because a restart creates a
new address and starts the wait again.

To skip the tunnel, run the app on localhost:

```shell
npm run dev -- --use-localhost
```

The CLI may ask to install a local HTTPS certificate. Open the app in a browser
on the same computer. Shopify can't send webhooks to localhost, so finished
[exports](#export) aren't saved to S3 in this mode.

To test exports when the default tunnel keeps failing, use
[ngrok](https://ngrok.com/). A free account includes a fixed address, so there's
no new one to wait for on each restart. After installing ngrok and adding your
authtoken, start the tunnel and leave it running:

```shell
ngrok http 8080 --url https://<your-ngrok-domain>
```

Then start the app in a second terminal. The port must match the one above:

```shell
npm run dev -- --tunnel-url=https://<your-ngrok-domain>:8080
```

### S3 bucket

The [export](#export) saves its files to a private S3 bucket in your own AWS
account. The seed scripts don't need it.

1. [Create an S3 bucket](https://docs.aws.amazon.com/AmazonS3/latest/userguide/create-bucket-overview.html).
   Leave **Block Public Access** on, because the output may include customer
   notes.

2. In the same AWS account,
   [create an IAM user](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_users_create.html)
   without console access, such as `returns-pipeline`. Attach this inline
   policy, with your bucket's name:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Action": ["s3:PutObject", "s3:GetObject"],
         "Resource": "arn:aws:s3:::YOUR_BUCKET/*"
       }
     ]
   }
   ```

   `s3:GetObject` is there for download links: a pre-signed URL only works if
   the user that signed it can read the file.

3. Create an access key for that user and add it to `~/.aws/credentials`, which
   keeps it out of this repo:

   ```ini
   [returns-pipeline]
   aws_access_key_id = ...
   aws_secret_access_key = ...
   ```

4. Copy the example environment file, then fill in your bucket's name and
   region:

   ```shell
   cp .env.example .env
   ```

   Keep `AWS_PROFILE` set. Without it, the AWS SDK may use your default AWS
   credentials instead.

5. If the app is running, restart `npm run dev` to load the new values.

This setup is for local development. A deployed app should use an IAM role or
its host's secret settings instead.

## Seed data

With the app installed on the store, run the scripts in this order:

```shell
npm run seed:catalog -- --store <name>.myshopify.com
npm run seed:orders -- --store <name>.myshopify.com
npm run seed:returns -- --store <name>.myshopify.com
```

| Script         | Creates                                                   | If you run it again                                         |
| -------------- | --------------------------------------------------------- | ----------------------------------------------------------- |
| `seed:catalog` | 9 products with 17 SKUs                                   | Updates the products in place and resets their stock levels |
| `seed:orders`  | 20 paid, fulfilled test orders, dated over the past weeks | Skips orders that already exist                             |
| `seed:returns` | 30 returns with customer notes: 25 refunded, 5 left open  | Skips steps that are already done                           |

Each script checks the store when it finishes and reports anything that doesn't
match. `seed:orders` takes about four minutes because dev stores accept only
five new orders per minute.

Options:

- `--dry-run` shows what would happen without changing the store.
- `--limit <n>` (orders and returns) processes only the first few.
- `--overwrite` (catalog) replaces products that share a handle with a seed
  product but weren't created by the script. Without it, the script stops.

**Refunds can't be undone**, so use a store you don't mind filling with test
data.

`seed:orders` saves the order IDs that `seed:returns` needs to
`.seed/<store>/orders.json`, which git ignores. If that file is missing, such as
on a fresh clone, run `seed:orders` again to recreate it.

### Checking a model's answers

[docs/demo-guide.md](docs/demo-guide.md) lists the patterns planted in the data,
questions to ask and the answers to expect. Don't give it to the model.

### Resetting between demos

To make the app's home page look as if nothing has been exported yet, run this
and refresh the page:

```shell
npm run demo:reset
```

It only hides past exports in the local database. You stay signed in, and the
files in S3 and the store's data aren't touched.

## Export

On the app's home page, **Start export** runs a Shopify
[bulk query](https://shopify.dev/docs/api/usage/bulk-operations/queries) over
the store's orders. When the query finishes, Shopify sends the app a
`bulk_operations/finish` webhook. The app then builds the rows and saves them to
S3 as a JSONL file, even if the page has been closed. **Download latest** opens a
link to the newest file that works for one minute.

Every export gets its own file, named by its start time and Shopify's ID for it:

```text
returns-export/<store>.myshopify.com/2026-12-16T23-03-38Z-9046683582637.jsonl
```

If the page says an export wasn't saved, look for the error in the `npm run dev`
output. Shopify resends a failed webhook for up to 4 hours, so the file may still
arrive once the problem is fixed.

Below the export controls, **What's in the export** shows each product's return
rate and up to five customer notes. It reads the latest saved file back from S3,
not Shopify, and is hidden while an export runs. To favor notes that add
something to the reason code, it skips ones that repeat a word from the reason,
then takes the longest for each product and reason. `summarize` in
`app/returns-export/summary.ts` does the calculations.

Each row is one unit ordered, so an item bought three times gives three rows. It
has the order, product and price, plus the return's status, reason, notes and
refund if that unit was returned. `ExportRow` in `app/returns-export/rows.ts`
lists every column.

- **Canceled and declined returns are left out**, so those units count as not
  returned.
- **Refund amounts are for the whole return.** Shopify's bulk query limits rule
  out amounts per item. If a return has several units, `returnTotalRefunded`
  repeats on each row, so don't sum it.
- **Refunds made without a return** have no amount or date. They only lower
  `lineCurrentQuantity`.
- **Customer details are left out**, but notes are free text and may contain
  some.

## Project structure

| Path                    | Contents                                             |
| ----------------------- | ---------------------------------------------------- |
| `app/`                  | The Shopify app: routes, webhooks and authentication |
| `app/returns-export/`   | The bulk query, its rows and saving them to S3       |
| `docs/`                 | The demo guide                                       |
| `prisma/`               | Schema and migrations for sessions and saved exports |
| `scripts/demo-reset.ts` | Hides past exports before a demo                     |
| `scripts/seed/`         | The seed scripts, with shared helpers in `lib/`      |
| `scripts/seed/data/`    | The products, orders and returns to create, as JSON  |
| `shopify.app.toml`      | App configuration: access scopes and webhooks        |

To check changes, run `npm run typecheck` and `npm run lint`.

## Design decisions

- **The seed scripts call Shopify through `shopify app execute`.** There are no
  access tokens to manage, and the CLI only allows changes on dev stores.
- **Seed data is separate from the code.** The JSON files refer to products by
  SKU and to orders by a seed key, because Shopify's IDs differ between stores.
- **The scripts can be resumed.** They find their earlier work on the store, so
  you can run an interrupted script again without creating duplicates.
- **The notes and reason codes disagree on purpose.** That makes it possible to
  compare what a model finds with and without the notes.

## Known limitations

- **The patterns are planted.** A right answer shows that the data reaches the
  model in a usable form, not how accurate it would be on real returns.
- **Return and refund dates aren't realistic.** Shopify can't backdate them, so
  they all carry the day the script ran. Use order dates for trends.
- **Only recent orders are exported.** Shopify limits apps to the last 60 days of
  orders unless it approves them for the `read_all_orders` scope.
- **The export is built in memory.** That's fine for a dev store, but a large
  store would need it streamed, and saved outside the webhook request, which
  Shopify cuts off after five seconds.

## Next steps

None of this is built yet. This is the plan for turning the manual export into a
daily sync, in build order:

1. **Record each export when it starts.** `latestExport()` takes the app's newest
   bulk query, and the webhook saves any that completes. Both break once there's
   a second kind. Store the ID that `startExport()` gets back, with its kind and
   status, and look exports up by that.
2. **Save outside the webhook request.** The webhook should only mark the export
   as finished and reply within
   [five seconds](https://shopify.dev/docs/apps/build/webhooks/verify-deliveries).
   A background worker then builds and uploads the file.
3. **Recover missed webhooks.**
   [Delivery isn't guaranteed](https://shopify.dev/docs/apps/build/apis/graphql-admin/bulk-operations/queries),
   so the worker should also check Shopify for recorded exports that were never
   saved. Result files expire after seven days. After that, run the export again.
4. **Merge by order.** A new return can change which unit's row it lands on, so
   replace all of an order's rows together. Keep one file per export, and after
   each one write a new full file: the previous full file with those orders' rows
   swapped out. Merge one export at a time, oldest first. **Download latest**
   should use the full file.
5. **Fetch only changed orders.** Filter on `updated_at`, from an hour before the
   last saved export started. Shopify's docs don't say whether a return changes
   its order's
   [`updatedAt`](https://shopify.dev/docs/api/admin-graphql/2026-07/objects/Order#field-Order.fields.updatedAt),
   so test creating, editing and closing one. If it doesn't, use the
   [return webhooks](https://shopify.dev/docs/apps/build/orders-fulfillment/returns-apps)
   to collect order IDs.
6. **Add [`read_all_orders`](https://shopify.dev/docs/api/usage/access-scopes#orders-permissions).**
   Without it, returns and refunds made after an order is 60 days old are missed,
   and its rows go stale. Once it's granted, run one full export.
7. **Schedule it.** A daily cron job starts the export for each store, using
   [`unauthenticated.admin(shop)`](https://shopify.dev/docs/api/shopify-app-react-router/v4/unauthenticated/unauthenticated-admin).
   It needs no signed-in user: it loads the store's saved offline token and
   refreshes it if needed.

## Further reading

- [Shopify's React Router app template](https://github.com/Shopify/shopify-app-template-react-router#readme),
  which this app started from
- [Shopify app development docs](https://shopify.dev/docs/apps/build), including
  the [tutorial for scaffolding an app](https://shopify.dev/docs/apps/build/scaffold-app)
- [Protected customer data requirements](https://shopify.dev/docs/apps/launch/protected-customer-data)
- [Shopify App React Router docs](https://shopify.dev/docs/api/shopify-app-react-router)
