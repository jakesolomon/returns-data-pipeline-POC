import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

/** What the returns script needs to know about an order. */
export interface ManifestOrder {
  key: string;
  orderId: string;
  name: string;
  processedAt: string;
  total: string;
  saleTransactionId: string | undefined;
  lineItems: { sku: string; price: string; fulfillmentLineItemId: string }[];
}

/** Reads a seed data file from scripts/seed/data. */
export async function readData<T>(name: string): Promise<T> {
  const url = new URL(`../data/${name}.json`, import.meta.url);
  return JSON.parse(await readFile(url, "utf8"));
}

function manifestUrl(store: string): URL {
  return new URL(`../../../.seed/${store}/orders.json`, import.meta.url);
}

/** Saves the IDs of a store's seeded orders and returns the file's path. */
export async function writeManifest(
  store: string,
  orders: ManifestOrder[],
): Promise<string> {
  const file = manifestUrl(store);
  await mkdir(new URL("./", file), { recursive: true });
  await writeFile(file, `${JSON.stringify({ orders }, null, 2)}\n`);
  return fileURLToPath(file);
}

export async function readManifest(store: string): Promise<ManifestOrder[]> {
  let contents: string;
  try {
    contents = await readFile(manifestUrl(store), "utf8");
  } catch {
    throw new Error(`No saved orders for ${store}. Run seed:orders first.`);
  }
  return JSON.parse(contents).orders;
}
