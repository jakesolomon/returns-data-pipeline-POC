/**
 * Creates returns, with customer notes, against the seeded orders.
 *
 *   npm run seed:returns -- --store <name>.myshopify.com [--limit <n>] [--dry-run]
 *
 * Run seed:orders first. Most returns are then refunded and closed; a few stay
 * open. Refunds can't be undone or backdated. Each step is skipped if it was
 * already done, so an interrupted run can be resumed by running it again.
 */
import process from "node:process";
import { parseArgs } from "node:util";
import {
  adminClient,
  assertNoUserErrors,
  type Admin,
  type UserError,
} from "./lib/admin.ts";
import { readData, readManifest, type ManifestOrder } from "./lib/data.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const CURRENCY = "USD";

interface SeedReturn {
  key: string;
  orderKey: string;
  sku: string;
  /** Handle of one of the store's return reason definitions. */
  reason: string;
  note: string;
  daysAfterOrder: number;
  /** Whether to refund and close the return, or leave it open. */
  refund: boolean;
  restock: boolean;
}

/** A seeded return joined to the IDs of the item it returns. */
interface PlannedReturn extends SeedReturn {
  order: ManifestOrder;
  price: string;
  fulfillmentLineItemId: string;
}

interface StoredReturn {
  id: string;
  name: string;
  status: string;
  returnLineItems: {
    nodes: {
      id: string;
      refundedQuantity: number;
      returnReasonNote: string;
      returnReasonDefinition: { handle: string } | null;
      fulfillmentLineItem: { id: string };
    }[];
  };
  reverseFulfillmentOrders: {
    nodes: {
      lineItems: { nodes: { id: string; dispositions: { type: string }[] }[] };
    }[];
  };
  refunds: {
    nodes: { totalRefundedSet: { shopMoney: { amount: string } } }[];
  };
}

const RETURN_FIELDS = `
  fragment ReturnFields on Return {
    id
    name
    status
    returnLineItems(first: 5) {
      nodes {
        id
        refundedQuantity
        ... on ReturnLineItem {
          returnReasonNote
          returnReasonDefinition { handle }
          fulfillmentLineItem { id }
        }
      }
    }
    reverseFulfillmentOrders(first: 2) {
      nodes { lineItems(first: 5) { nodes { id dispositions { type } } } }
    }
    refunds(first: 5) { nodes { totalRefundedSet { shopMoney { amount } } } }
  }`;

const STORE_STATE = `
  query StoreState($reasons: [String!]) {
    shop { name myshopifyDomain }
    location { id }
    returnReasonDefinitions(first: 50, handles: $reasons) { nodes { id handle } }
  }`;

const SEEDED_RETURNS = `
  query SeededReturns($query: String!) {
    orders(first: 50, query: $query) {
      nodes { returns(first: 10) { nodes { ...ReturnFields } } }
    }
  }
  ${RETURN_FIELDS}`;

const RETURN_CREATE = `
  mutation CreateReturn($input: ReturnInput!) {
    returnCreate(returnInput: $input) {
      return { ...ReturnFields }
      userErrors { field message }
    }
  }
  ${RETURN_FIELDS}`;

const RETURN_PROCESS = `
  mutation ProcessReturn($input: ReturnProcessInput!) {
    returnProcess(input: $input) {
      return { status }
      userErrors { field message }
    }
  }`;

const RETURN_CLOSE = `
  mutation CloseReturn($id: ID!) {
    returnClose(id: $id) {
      return { status }
      userErrors { field message }
    }
  }`;

/** Returns the returns on seeded orders, keyed by fulfillment line item ID. */
async function readStoredReturns(
  admin: Admin,
  seedTag: string,
): Promise<Map<string, StoredReturn>> {
  const { orders } = await admin<{
    orders: { nodes: { returns: { nodes: StoredReturn[] } }[] };
  }>(SEEDED_RETURNS, { query: `tag:${seedTag}` });
  return new Map(
    orders.nodes
      .flatMap(({ returns }) => returns.nodes)
      .map((stored) => [
        stored.returnLineItems.nodes[0].fulfillmentLineItem.id,
        stored,
      ]),
  );
}

function planReturn(seed: SeedReturn, orders: ManifestOrder[]): PlannedReturn {
  const order = orders.find(({ key }) => key === seed.orderKey);
  const item = order?.lineItems.find(({ sku }) => sku === seed.sku);
  if (!order || !item) {
    throw new Error(
      `${seed.key}: ${seed.orderKey} has no ${seed.sku}. Run seed:orders first.`,
    );
  }
  return {
    ...seed,
    order,
    price: item.price,
    fulfillmentLineItemId: item.fulfillmentLineItemId,
  };
}

function requestedAt({ order, daysAfterOrder }: PlannedReturn): string {
  const time = Date.parse(order.processedAt) + daysAfterOrder * DAY_MS;
  return new Date(Math.min(time, Date.now())).toISOString();
}

async function createReturn(
  admin: Admin,
  planned: PlannedReturn,
  reasonId: string,
): Promise<StoredReturn> {
  const { returnCreate } = await admin<{
    returnCreate: { return: StoredReturn; userErrors: UserError[] };
  }>(RETURN_CREATE, {
    input: {
      orderId: planned.order.orderId,
      requestedAt: requestedAt(planned),
      returnLineItems: [
        {
          fulfillmentLineItemId: planned.fulfillmentLineItemId,
          quantity: 1,
          returnReasonDefinitionId: reasonId,
          returnReasonNote: planned.note,
        },
      ],
    },
  });
  assertNoUserErrors(returnCreate, `Could not create ${planned.key}`);
  return returnCreate.return;
}

/** Refunds the item's price and records whether it went back into stock. */
async function refundReturn(
  admin: Admin,
  planned: PlannedReturn,
  stored: StoredReturn,
  locationId: string,
): Promise<void> {
  const [reverseOrder] = stored.reverseFulfillmentOrders.nodes;
  const { returnProcess } = await admin<{
    returnProcess: { userErrors: UserError[] };
  }>(RETURN_PROCESS, {
    input: {
      returnId: stored.id,
      notifyCustomer: false,
      returnLineItems: [
        {
          id: stored.returnLineItems.nodes[0].id,
          quantity: 1,
          dispositions: [
            {
              reverseFulfillmentOrderLineItemId:
                reverseOrder.lineItems.nodes[0].id,
              quantity: 1,
              dispositionType: planned.restock ? "RESTOCKED" : "NOT_RESTOCKED",
              locationId,
            },
          ],
        },
      ],
      financialTransfer: {
        issueRefund: {
          orderTransactions: [
            {
              parentId: planned.order.saleTransactionId,
              transactionAmount: {
                amount: planned.price,
                currencyCode: CURRENCY,
              },
            },
          ],
        },
      },
    },
  });
  assertNoUserErrors(returnProcess, `Could not refund ${planned.key}`);
}

async function closeReturn(
  admin: Admin,
  planned: PlannedReturn,
  id: string,
): Promise<void> {
  const { returnClose } = await admin<{
    returnClose: { userErrors: UserError[] };
  }>(RETURN_CLOSE, { id });
  assertNoUserErrors(returnClose, `Could not close ${planned.key}`);
}

function totalRefunded({ refunds }: StoredReturn): number {
  return refunds.nodes.reduce(
    (sum, { totalRefundedSet }) =>
      sum + Number(totalRefundedSet.shopMoney.amount),
    0,
  );
}

function findProblems(
  planned: PlannedReturn,
  stored: StoredReturn | undefined,
): string[] {
  if (!stored) return [`${planned.key}: missing`];
  const item = stored.returnLineItems.nodes[0];
  const dispositions = stored.reverseFulfillmentOrders.nodes
    .flatMap(({ lineItems }) => lineItems.nodes)
    .flatMap(({ dispositions }) => dispositions.map(({ type }) => type))
    .join();

  const disposition = planned.restock ? "RESTOCKED" : "NOT_RESTOCKED";
  const checks = [
    ["status", stored.status, planned.refund ? "CLOSED" : "OPEN"],
    ["reason", item.returnReasonDefinition?.handle, planned.reason],
    ["note", item.returnReasonNote, planned.note],
    [
      "refund",
      totalRefunded(stored).toFixed(2),
      Number(planned.refund ? planned.price : 0).toFixed(2),
    ],
    ["disposition", dispositions, planned.refund ? disposition : ""],
  ];
  return checks
    .filter(([, actual, expected]) => actual !== expected)
    .map(
      ([name, actual, expected]) =>
        `${planned.key}: ${name} is "${actual}", expected "${expected}"`,
    );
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
  const { returns } = await readData<{ returns: SeedReturn[] }>("returns");
  const reasons = [...new Set(returns.map(({ reason }) => reason))];

  const { shop, location, returnReasonDefinitions } = await admin<{
    shop: { name: string; myshopifyDomain: string };
    location: { id: string } | null;
    returnReasonDefinitions: { nodes: { id: string; handle: string }[] };
  }>(STORE_STATE, { reasons });
  console.log(`Store: ${shop.name} (${shop.myshopifyDomain})`);
  if (!location) throw new Error("The store has no primary location.");

  const reasonIds = new Map(
    returnReasonDefinitions.nodes.map(({ handle, id }) => [handle, id]),
  );
  const unknown = reasons.filter((reason) => !reasonIds.has(reason));
  if (unknown.length > 0) {
    throw new Error(`The store has no return reasons: ${unknown.join(", ")}`);
  }

  const orders = await readManifest(shop.myshopifyDomain);
  const planned = returns
    .map((seed) => planReturn(seed, orders))
    .slice(0, limit);
  const existing = await readStoredReturns(admin, seedTag);

  for (const item of planned) {
    const summary = `${item.key}  ${item.order.name}  ${item.sku}  ${item.reason}  $${item.price}`;
    let stored = existing.get(item.fulfillmentLineItemId);
    const steps = [
      !stored && "create",
      item.refund &&
        !stored?.returnLineItems.nodes[0].refundedQuantity &&
        "refund",
      item.refund && stored?.status !== "CLOSED" && "close",
    ].filter((step) => typeof step === "string");

    console.log(`${steps.join(" + ") || "already done"}  ${summary}`);
    if (options["dry-run"]) continue;

    stored ??= await createReturn(
      admin,
      item,
      reasonIds.get(item.reason) as string,
    );
    if (steps.includes("refund")) {
      await refundReturn(admin, item, stored, location.id);
    }
    if (steps.includes("close")) await closeReturn(admin, item, stored.id);
  }
  if (options["dry-run"]) {
    console.log("\nDry run: nothing was changed.");
    return;
  }

  const final = await readStoredReturns(admin, seedTag);
  const problems = planned.flatMap((item) =>
    findProblems(item, final.get(item.fulfillmentLineItemId)),
  );
  if (problems.length > 0) {
    throw new Error(`Returns aren't as expected:\n  ${problems.join("\n  ")}`);
  }
  const refunded = planned.filter(({ refund }) => refund);
  const amount = refunded.reduce((sum, { price }) => sum + Number(price), 0);
  console.log(
    `\nVerified ${planned.length} returns: ${refunded.length} refunded ` +
      `($${amount.toFixed(2)}), ${planned.length - refunded.length} open.`,
  );
}

main().catch((error) => {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
});
