/**
 * Turns the JSONL file from the bulk query into one row per unit ordered.
 *
 * Shopify writes every order, line item, return, return line and refund on its
 * own line, linked by `__parentId`.
 */

interface Money {
  shopMoney: { amount: string };
}

interface BulkObject {
  id: string;
  __parentId?: string;
}

interface Order extends BulkObject {
  name: string;
  processedAt: string;
  cancelledAt: string | null;
  displayFulfillmentStatus: string;
  sourceName: string | null;
  discountCodes: string[];
  currencyCode: string;
}

interface LineItem extends BulkObject {
  title: string;
  variantTitle: string | null;
  sku: string | null;
  vendor: string | null;
  quantity: number;
  currentQuantity: number;
  originalUnitPriceSet: Money;
  discountedUnitPriceAfterAllDiscountsSet: Money;
  product: {
    id: string;
    productType: string;
    tags: string[];
    category: { fullName: string } | null;
  } | null;
  variant: {
    id: string;
    selectedOptions: { name: string; value: string }[];
  } | null;
}

interface Return extends BulkObject {
  name: string;
  status: string;
  createdAt: string;
  closedAt: string | null;
  totalQuantity: number;
}

interface ReturnLineItem extends BulkObject {
  quantity: number;
  refundedQuantity: number;
  returnReasonNote: string;
  customerNote: string | null;
  returnReasonDefinition: { handle: string; name: string } | null;
  /** Missing on returns that Shopify couldn't match to an order's item. */
  fulfillmentLineItem?: { lineItem: { id: string } };
  restockingFee?: { percentage: number } | null;
}

interface Refund extends BulkObject {
  processedAt: string;
  totalRefundedSet: Money;
}

/** Amounts are in the store's currency, given by `currency`. */
export interface ExportRow {
  orderId: string;
  orderName: string;
  orderedAt: string;
  orderCancelledAt: string | null;
  orderFulfillmentStatus: string;
  orderSource: string | null;
  orderDiscountCodes: string[];
  currency: string;

  lineItemId: string;
  /** Position of this unit within its line item, from 1 to `lineQuantity`. */
  unitNumber: number;
  lineQuantity: number;
  /** Units left on the line after refunds and order edits. */
  lineCurrentQuantity: number;
  productId: string | null;
  variantId: string | null;
  productTitle: string;
  variantTitle: string | null;
  variantOptions: Record<string, string>;
  sku: string | null;
  vendor: string | null;
  productType: string | null;
  productCategory: string | null;
  productTags: string[];
  unitPrice: number;
  unitPriceAfterDiscounts: number;

  /** Whether a return exists for this unit, including open and requested ones. */
  returned: boolean;
  returnId: string | null;
  returnName: string | null;
  returnStatus: string | null;
  returnCreatedAt: string | null;
  returnClosedAt: string | null;
  daysFromOrderToReturn: number | null;
  returnReasonCode: string | null;
  returnReason: string | null;
  /** The note saved with the return reason. */
  returnReasonNote: string | null;
  /** The note the customer wrote when requesting the return themselves. */
  returnCustomerNote: string | null;
  restockingFeePercentage: number | null;
  refunded: boolean;
  /**
   * Units in, and amount refunded for, the whole return. The amount repeats on
   * each of the return's rows, so don't sum it across rows.
   */
  returnTotalUnits: number | null;
  returnTotalRefunded: number | null;
  returnLastRefundedAt: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The item was never sent back under these, so they don't count as returns. */
const VOID_RETURN_STATUSES = ["CANCELED", "DECLINED"];

function amount({ shopMoney }: Money): number {
  return Number(shopMoney.amount);
}

function groupBy<T>(items: T[], key: (item: T) => string | undefined) {
  const groups = new Map<string | undefined, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

/** Sorts the file's objects by type, read from IDs like gid://shopify/Order/1. */
function parse(jsonl: string) {
  const objects = jsonl
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as BulkObject);
  const byType = groupBy(objects, ({ id }) => id.split("/")[3]);
  const ofType = <T extends BulkObject>(type: string) =>
    (byType.get(type) ?? []) as T[];

  return {
    orders: ofType<Order>("Order"),
    lineItems: ofType<LineItem>("LineItem"),
    returns: ofType<Return>("Return"),
    returnLineItems: ofType<ReturnLineItem>("ReturnLineItem"),
    refunds: ofType<Refund>("Refund"),
  };
}

function orderColumns(order: Order) {
  return {
    orderId: order.id,
    orderName: order.name,
    orderedAt: order.processedAt,
    orderCancelledAt: order.cancelledAt,
    orderFulfillmentStatus: order.displayFulfillmentStatus,
    orderSource: order.sourceName,
    orderDiscountCodes: order.discountCodes,
    currency: order.currencyCode,
  };
}

function itemColumns(item: LineItem) {
  return {
    lineItemId: item.id,
    lineQuantity: item.quantity,
    lineCurrentQuantity: item.currentQuantity,
    productId: item.product?.id ?? null,
    variantId: item.variant?.id ?? null,
    productTitle: item.title,
    variantTitle: item.variantTitle,
    variantOptions: Object.fromEntries(
      (item.variant?.selectedOptions ?? []).map(({ name, value }) => [
        name,
        value,
      ]),
    ),
    sku: item.sku,
    vendor: item.vendor,
    productType: item.product?.productType || null,
    productCategory: item.product?.category?.fullName ?? null,
    productTags: item.product?.tags ?? [],
    unitPrice: amount(item.originalUnitPriceSet),
    unitPriceAfterDiscounts: amount(
      item.discountedUnitPriceAfterAllDiscountsSet,
    ),
  };
}

const NO_RETURN = {
  returned: false,
  returnId: null,
  returnName: null,
  returnStatus: null,
  returnCreatedAt: null,
  returnClosedAt: null,
  daysFromOrderToReturn: null,
  returnReasonCode: null,
  returnReason: null,
  returnReasonNote: null,
  returnCustomerNote: null,
  restockingFeePercentage: null,
  refunded: false,
  returnTotalUnits: null,
  returnTotalRefunded: null,
  returnLastRefundedAt: null,
};

/** Returns one set of columns for each unit on the return line. */
function returnColumns(
  line: ReturnLineItem,
  parent: Return,
  refunds: Refund[],
  order: Order,
) {
  const elapsed = Date.parse(parent.createdAt) - Date.parse(order.processedAt);
  const refundDates = refunds.map(({ processedAt }) => processedAt).sort();
  const refundCents = refunds.reduce(
    (sum, { totalRefundedSet }) =>
      sum + Math.round(amount(totalRefundedSet) * 100),
    0,
  );
  const columns = {
    returned: true,
    returnId: parent.id,
    returnName: parent.name,
    returnStatus: parent.status,
    returnCreatedAt: parent.createdAt,
    returnClosedAt: parent.closedAt,
    daysFromOrderToReturn: Math.floor(elapsed / DAY_MS),
    returnReasonCode: line.returnReasonDefinition?.handle ?? null,
    returnReason: line.returnReasonDefinition?.name ?? null,
    returnReasonNote: line.returnReasonNote || null,
    returnCustomerNote: line.customerNote || null,
    restockingFeePercentage: line.restockingFee?.percentage ?? null,
    returnTotalUnits: parent.totalQuantity,
    returnTotalRefunded: refundCents / 100,
    returnLastRefundedAt: refundDates.at(-1) ?? null,
  };
  return Array.from({ length: line.quantity }, (_, index) => ({
    ...columns,
    refunded: index < line.refundedQuantity,
  }));
}

/**
 * Builds one row per unit ordered, so an item bought three times gives three
 * rows. If one of the three comes back, only the first row has the return.
 */
export function toRows(jsonl: string): ExportRow[] {
  const { orders, lineItems, returns, returnLineItems, refunds } = parse(jsonl);
  const ordersById = new Map(orders.map((order) => [order.id, order]));
  const returnsById = new Map(returns.map((parent) => [parent.id, parent]));
  const refundsByReturn = groupBy(refunds, ({ __parentId }) => __parentId);
  const returnLinesByItem = groupBy(
    returnLineItems,
    ({ fulfillmentLineItem }) => fulfillmentLineItem?.lineItem.id,
  );

  return lineItems.flatMap((item) => {
    const order = ordersById.get(item.__parentId as string) as Order;
    const returnedUnits = (returnLinesByItem.get(item.id) ?? []).flatMap(
      (line) => {
        const parent = returnsById.get(line.__parentId as string) as Return;
        if (VOID_RETURN_STATUSES.includes(parent.status)) return [];
        return returnColumns(
          line,
          parent,
          refundsByReturn.get(parent.id) ?? [],
          order,
        );
      },
    );
    return Array.from({ length: item.quantity }, (_, index) => ({
      ...orderColumns(order),
      ...itemColumns(item),
      unitNumber: index + 1,
      ...(returnedUnits[index] ?? NO_RETURN),
    }));
  });
}
