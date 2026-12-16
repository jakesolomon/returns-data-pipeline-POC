# Returns data pipeline POC

A Shopify app that explores whether a store's returns data, customer notes
included, can give a model enough to explain why products come back.

Reason codes alone often mislead. A customer might pick "changed my mind" and
then write that the board felt a size too small. This project seeds a dev store
with returns like that, so a model's answers can be checked against known
patterns.

## Status

- **Built:** scripts that seed a dev store with products, orders and returns.
- **Not built yet:** the pipeline itself. The code in `app/` is still the
  starter code from Shopify's React Router template.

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

4. Start the app, then press `P` to open it and install it on your dev store:

   ```shell
   npm run dev
   ```

There's no `.env` file to create: the Shopify CLI supplies the environment
variables and prepares the local SQLite database, which only stores sessions.

If you see `The table main.Session does not exist`, run `npm run setup`.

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

## Project structure

| Path                 | Contents                                              |
| -------------------- | ----------------------------------------------------- |
| `app/`               | The Shopify app: routes, webhooks and authentication  |
| `docs/`              | The demo guide                                        |
| `prisma/`            | Schema and migrations for session storage             |
| `scripts/seed/`      | The seed scripts, with shared helpers in `lib/`       |
| `scripts/seed/data/` | The products, orders and returns to create, as JSON   |
| `shopify.app.toml`   | App configuration: access scopes, webhooks and events |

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

## Further reading

- [Shopify's React Router app template](https://github.com/Shopify/shopify-app-template-react-router#readme),
  which this app started from
- [Shopify app development docs](https://shopify.dev/docs/apps/build), including
  the [tutorial for scaffolding an app](https://shopify.dev/docs/apps/build/scaffold-app)
- [Protected customer data requirements](https://shopify.dev/docs/apps/launch/protected-customer-data)
- [Shopify App React Router docs](https://shopify.dev/docs/api/shopify-app-react-router)
