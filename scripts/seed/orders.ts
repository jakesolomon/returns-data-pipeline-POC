/**
 * Creates the paid, fulfilled orders the returns script builds on.
 *
 *   npm run seed:orders -- --store <name>.myshopify.com [--limit <n>] [--dry-run]
 *
 * Run seed:catalog first. Orders already on the store are skipped, so an
 * interrupted run can be resumed by running it again. The IDs needed to create
 * returns are saved to .seed/<store>/orders.json.
 */
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import {
  adminClient,
  assertNoUserErrors,
  type Admin,
  type UserError,
} from "./lib/admin.ts";
import { readData, writeManifest, type ManifestOrder } from "./lib/data.ts";

interface SeedOrder {
  key: string;
  daysAgo: number;
  email: string;
  skus: string[];
}

interface StoreVariant {
  id: string;
  sku: string;
  price: string;
}

interface StoreState {
  shop: { name: string; myshopifyDomain: string; currencyCode: string };
  location: { id: string } | null;
  productVariants: { nodes: StoreVariant[] };
}

interface Money {
  shopMoney: { amount: string };
}

/** An order as stored on Shopify. */
interface StoredOrder {
  id: string;
  name: string;
  sourceIdentifier: string;
  processedAt: string;
  displayFinancialStatus: string | null;
  displayFulfillmentStatus: string;
  totalPriceSet: Money;
  transactions: { id: string; kind: string; status: string }[];
  fulfillments: {
    fulfillmentLineItems: {
      nodes: {
        id: string;
        quantity: number | null;
        lineItem: { sku: string; originalUnitPriceSet: Money };
      }[];
    };
  }[];
}

interface OrderContext {
  seedTag: string;
  variants: Map<string, StoreVariant>;
  locationId: string;
  now: number;
}

interface OrderCreateResult {
  orderCreate: {
    order: { id: string; name: string };
    userErrors: UserError[];
  };
}

// Dev stores accept at most five new orders per minute.
const ORDER_INTERVAL_MS = 12_500;
const DAY_MS = 24 * 60 * 60 * 1000;
const CURRENCY = "USD";

const STORE_STATE = `
  query StoreState($query: String!) {
    shop { name myshopifyDomain currencyCode }
    location { id }
    productVariants(first: 100, query: $query) { nodes { id sku price } }
  }`;

const SEEDED_ORDERS = `
  query SeededOrders($query: String!) {
    orders(first: 50, query: $query, sortKey: PROCESSED_AT) {
      nodes {
        id
        name
        sourceIdentifier
        processedAt
        displayFinancialStatus
        displayFulfillmentStatus
        totalPriceSet { shopMoney { amount } }
        transactions(first: 5) { id kind status }
        fulfillments(first: 5) {
          fulfillmentLineItems(first: 20) {
            nodes {
              id
              quantity
              lineItem { sku originalUnitPriceSet { shopMoney { amount } } }
            }
          }
        }
      }
    }
  }`;

const ORDER_CREATE = `
  mutation SeedOrder($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
    orderCreate(order: $order, options: $options) {
      order { id name }
      userErrors { field message code }
    }
  }`;

/** Returns the seeded orders on the store, keyed by their seed key. */
async function readSeededOrders(
  admin: Admin,
  seedTag: string,
): Promise<Map<string, StoredOrder>> {
  const { orders } = await admin<{ orders: { nodes: StoredOrder[] } }>(
    SEEDED_ORDERS,
    { query: `tag:${seedTag}` },
  );
  return new Map(orders.nodes.map((order) => [order.sourceIdentifier, order]));
}

/** Waits for newly created orders to show up in search, then returns them. */
async function waitForOrders(
  admin: Admin,
  seedTag: string,
  keys: string[],
): Promise<Map<string, StoredOrder>> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const stored = await readSeededOrders(admin, seedTag);
    if (keys.every((key) => stored.has(key))) return stored;
    await sleep(3000);
  }
  throw new Error("Some created orders aren't searchable yet. Run this again.");
}

function toOrderInput(
  order: SeedOrder,
  { seedTag, variants, locationId, now }: OrderContext,
) {
  const lines = order.skus.map((sku) => variants.get(sku) as StoreVariant);
  const total = lines.reduce((sum, { price }) => sum + Number(price), 0);
  const processedAt = new Date(now - order.daysAgo * DAY_MS).toISOString();
  return {
    test: true,
    sourceIdentifier: order.key,
    tags: [seedTag],
    email: order.email,
    currency: CURRENCY,
    processedAt,
    lineItems: lines.map(({ id }) => ({ variantId: id, quantity: 1 })),
    fulfillment: { locationId, notifyCustomer: false },
    // Refunds are issued against a sale, so "paid" needs a real transaction.
    transactions: [
      {
        kind: "SALE",
        status: "SUCCESS",
        gateway: "manual",
        test: true,
        processedAt,
        amountSet: {
          shopMoney: { amount: total.toFixed(2), currencyCode: CURRENCY },
        },
      },
    ],
  };
}

/** Converts a stored order to what the returns script needs. */
function toManifestEntry(order: StoredOrder): ManifestOrder {
  return {
    key: order.sourceIdentifier,
    orderId: order.id,
    name: order.name,
    processedAt: order.processedAt,
    total: order.totalPriceSet.shopMoney.amount,
    saleTransactionId: order.transactions.find(
      ({ kind, status }) => kind === "SALE" && status === "SUCCESS",
    )?.id,
    lineItems: order.fulfillments
      .flatMap(({ fulfillmentLineItems }) => fulfillmentLineItems.nodes)
      .map(({ id, lineItem }) => ({
        sku: lineItem.sku,
        price: lineItem.originalUnitPriceSet.shopMoney.amount,
        fulfillmentLineItemId: id,
      })),
  };
}

function findProblems(
  expected: SeedOrder,
  stored: StoredOrder,
  entry: ManifestOrder,
): string[] {
  const problems: string[] = [];
  // An order that already has returns is no longer plain PAID; that's fine.
  if (
    !["PAID", "PARTIALLY_REFUNDED", "REFUNDED"].includes(
      stored.displayFinancialStatus as string,
    )
  ) {
    problems.push(`payment is ${stored.displayFinancialStatus}`);
  }
  if (stored.displayFulfillmentStatus !== "FULFILLED") {
    problems.push(`fulfillment is ${stored.displayFulfillmentStatus}`);
  }
  if (!entry.saleTransactionId) problems.push("no sale transaction");

  const skus = entry.lineItems.map(({ sku }) => sku).sort();
  if (skus.join() !== [...expected.skus].sort().join()) {
    problems.push(`fulfilled items are [${skus.join(", ")}]`);
  }
  const itemTotal = entry.lineItems.reduce(
    (sum, i) => sum + Number(i.price),
    0,
  );
  if (Math.abs(itemTotal - Number(entry.total)) > 0.001) {
    problems.push(`total is ${entry.total}, but items add up to ${itemTotal}`);
  }
  return problems.map((problem) => `${expected.key}: ${problem}`);
}

async function main() {
  const { values: options } = parseArgs({
    options: {
      store: { type: "string" },
      limit: { type: "string" },
      "dry-run": { type: "boolean", default: false },
    },
  });
  const limit = options.limit === undefined ? Infinity : Number(options.limit);
  if (!(limit > 0)) throw new Error("--limit must be a positive number.");

  const admin = adminClient(options.store);
  const { seedTag } = await readData<{ seedTag: string }>("catalog");
  const { orders } = await readData<{ orders: SeedOrder[] }>("orders");

  const { shop, location, productVariants } = await admin<StoreState>(
    STORE_STATE,
    {
      query: `tag:${seedTag}`,
    },
  );
  console.log(`Store: ${shop.name} (${shop.myshopifyDomain})`);
  if (!location) throw new Error("The store has no primary location.");
  if (shop.currencyCode !== CURRENCY) {
    throw new Error(`Expected a ${CURRENCY} store, not ${shop.currencyCode}.`);
  }

  const variants = new Map(productVariants.nodes.map((v) => [v.sku, v]));
  const missing = new Set(
    orders.flatMap(({ skus }) => skus).filter((sku) => !variants.has(sku)),
  );
  if (missing.size > 0) {
    throw new Error(
      `Run seed:catalog first. Missing SKUs: ${[...missing].join(", ")}`,
    );
  }

  const existing = await readSeededOrders(admin, seedTag);
  const pending = orders.filter(({ key }) => !existing.has(key));
  const toCreate = pending.slice(0, limit);
  console.log(
    `${existing.size} of ${orders.length} orders exist; creating ${toCreate.length}.\n`,
  );

  const context = {
    seedTag,
    variants,
    locationId: location.id,
    now: Date.now(),
  };
  for (const [i, order] of toCreate.entries()) {
    const input = toOrderInput(order, context);
    const summary = `${order.key}  ${input.processedAt.slice(0, 10)}  $${input.transactions[0].amountSet.shopMoney.amount}  [${order.skus.join(", ")}]`;
    if (options["dry-run"]) {
      console.log(`would create  ${summary}`);
      continue;
    }

    const startedAt = Date.now();
    const { orderCreate } = await admin<OrderCreateResult>(ORDER_CREATE, {
      order: input,
      options: {
        inventoryBehaviour: "DECREMENT_OBEYING_POLICY",
        sendReceipt: false,
        sendFulfillmentReceipt: false,
      },
    });
    assertNoUserErrors(orderCreate, `Could not create ${order.key}`);
    console.log(`created ${orderCreate.order.name}  ${summary}`);

    if (i < toCreate.length - 1) {
      await sleep(Math.max(0, startedAt + ORDER_INTERVAL_MS - Date.now()));
    }
  }
  if (options["dry-run"]) {
    console.log("\nDry run: nothing was changed.");
    return;
  }

  const expected = orders.filter(
    (order) => existing.has(order.key) || toCreate.includes(order),
  );
  const stored = await waitForOrders(
    admin,
    seedTag,
    expected.map(({ key }) => key),
  );
  const manifest = expected.map(({ key }) =>
    toManifestEntry(stored.get(key) as StoredOrder),
  );
  const problems = expected.flatMap((order, i) =>
    findProblems(order, stored.get(order.key) as StoredOrder, manifest[i]),
  );
  if (problems.length > 0) {
    throw new Error(`Orders aren't as expected:\n  ${problems.join("\n  ")}`);
  }

  const file = await writeManifest(shop.myshopifyDomain, manifest);
  const units = manifest.flatMap(({ lineItems }) => lineItems).length;
  console.log(`\nVerified ${manifest.length} orders and ${units} units.`);
  console.log(`Saved IDs to ${file}`);
}

main().catch((error) => {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
});
