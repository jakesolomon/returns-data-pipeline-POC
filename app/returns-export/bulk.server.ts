import type { authenticate } from "../shopify.server";

type Admin = Awaited<ReturnType<typeof authenticate.admin>>["admin"];

/**
 * Bulk queries allow at most five connections, nested two levels deep, and this
 * uses all five. That rules out per-item refund amounts and restocking details,
 * which sit deeper.
 */
const RETURNS_EXPORT_QUERY = `#graphql
  query ReturnsExport {
    orders {
      edges {
        node {
          id
          name
          processedAt
          cancelledAt
          displayFulfillmentStatus
          sourceName
          discountCodes
          currencyCode
          lineItems {
            edges {
              node {
                id
                title
                variantTitle
                sku
                vendor
                quantity
                currentQuantity
                originalUnitPriceSet { shopMoney { amount } }
                discountedUnitPriceAfterAllDiscountsSet { shopMoney { amount } }
                product { id productType tags category { fullName } }
                variant { id selectedOptions { name value } }
              }
            }
          }
          returns {
            edges {
              node {
                id
                name
                status
                createdAt
                closedAt
                totalQuantity
                returnLineItems {
                  edges {
                    node {
                      id
                      quantity
                      refundedQuantity
                      returnReasonNote
                      customerNote
                      returnReasonDefinition { handle name }
                      ... on ReturnLineItem {
                        fulfillmentLineItem { lineItem { id } }
                        restockingFee { percentage }
                      }
                    }
                  }
                }
                refunds {
                  edges {
                    node {
                      id
                      processedAt
                      totalRefundedSet { shopMoney { amount } }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
`;

export interface BulkExport {
  id: string;
  status:
    | "CREATED"
    | "RUNNING"
    | "COMPLETED"
    | "CANCELING"
    | "CANCELED"
    | "EXPIRED"
    | "FAILED";
  errorCode: string | null;
  createdAt: string;
  completedAt: string | null;
  /** Number of orders read. Barely updates while a small export runs. */
  rootObjectCount: string;
  /** Null until the export completes, or if it found nothing. */
  url: string | null;
}

/** Starts the export and returns an error message if Shopify rejected it. */
export async function startExport(admin: Admin): Promise<string | null> {
  const response = await admin.graphql(
    `#graphql
      mutation StartReturnsExport($query: String!) {
        bulkOperationRunQuery(query: $query, groupObjects: false) {
          bulkOperation { id }
          userErrors { field message }
        }
      }`,
    { variables: { query: RETURNS_EXPORT_QUERY } },
  );
  const { data } = await response.json();
  const errors: { message: string }[] = data.bulkOperationRunQuery.userErrors;
  return errors.length > 0
    ? errors.map(({ message }) => message).join(" ")
    : null;
}

const BULK_EXPORT_FIELDS = `#graphql
  fragment BulkExportFields on BulkOperation {
    id
    status
    errorCode
    createdAt
    completedAt
    rootObjectCount
    url
  }`;

/**
 * Returns the most recent export on the store. This is the app's only bulk
 * query, so any bulk query it finds is an export.
 */
export async function latestExport(admin: Admin): Promise<BulkExport | null> {
  const response = await admin.graphql(
    `#graphql
      query LatestReturnsExport {
        bulkOperations(first: 1, query: "operation_type:QUERY") {
          nodes { ...BulkExportFields }
        }
      }
      ${BULK_EXPORT_FIELDS}`,
  );
  const { data } = await response.json();
  return data.bulkOperations.nodes[0] ?? null;
}

export async function findExport(
  admin: Admin,
  id: string,
): Promise<BulkExport | null> {
  const response = await admin.graphql(
    `#graphql
      query ReturnsExportById($id: ID!) {
        bulkOperation(id: $id) { ...BulkExportFields }
      }
      ${BULK_EXPORT_FIELDS}`,
    { variables: { id } },
  );
  const { data } = await response.json();
  return data.bulkOperation;
}
