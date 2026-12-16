/**
 * Seeds the product catalog the order and return scripts build on.
 *
 *   npm run seed:catalog -- --store <name>.myshopify.com [--dry-run] [--overwrite]
 *
 * Products are matched by handle, so re-running updates them in place. IDs
 * differ between stores: later scripts must look variants up by SKU.
 */
import { readFile } from "node:fs/promises";
import process from "node:process";
import { parseArgs } from "node:util";
import { adminClient, assertNoUserErrors } from "./lib/admin.mjs";

const PRODUCT_SET = `
  mutation SeedProduct($input: ProductSetInput!, $identifier: ProductSetIdentifiers) {
    productSet(synchronous: true, input: $input, identifier: $identifier) {
      product { id }
      userErrors { field message code }
    }
  }`;

const STORE_INFO = `
  query StoreInfo {
    shop { name myshopifyDomain currencyCode }
    location { id name }
  }`;

function productsByHandleQuery(products) {
  const params = products.map((_, i) => `$h${i}: String!`).join(", ");
  const fields = products.map(
    (_, i) => `p${i}: productByIdentifier(identifier: {handle: $h${i}}) {
      tags
      variants(first: 50) { nodes { sku price inventoryQuantity } }
    }`,
  );
  return `query CatalogState(${params}) { ${fields.join("\n")} }`;
}

/** Returns the store's current products, in catalog order (null if missing). */
async function readProducts(admin, products) {
  const variables = Object.fromEntries(
    products.map(({ handle }, i) => [`h${i}`, handle]),
  );
  const data = await admin(productsByHandleQuery(products), variables);
  return products.map((_, i) => data[`p${i}`]);
}

function toProductSetInput(product, seedTag, locationId) {
  const { optionName, variants, tags, ...fields } = product;
  return {
    ...fields,
    status: "ACTIVE",
    tags: [...tags, seedTag],
    productOptions: [
      {
        name: optionName,
        position: 1,
        values: variants.map(({ optionValue }) => ({ name: optionValue })),
      },
    ],
    variants: variants.map(({ optionValue, quantity, ...variant }) => ({
      ...variant,
      optionValues: [{ optionName, name: optionValue }],
      inventoryItem: { tracked: true },
      inventoryQuantities: [{ locationId, name: "available", quantity }],
    })),
  };
}

function findMismatches(products, stored) {
  return products.flatMap((product, i) => {
    if (!stored[i]) return [`${product.handle}: missing`];
    const found = new Map(stored[i].variants.nodes.map((v) => [v.sku, v]));
    const problems = product.variants.flatMap(({ sku, price }) => {
      const variant = found.get(sku);
      if (!variant) return [`${sku}: missing`];
      if (Number(variant.price) !== Number(price)) {
        return [`${sku}: price is ${variant.price}, expected ${price}`];
      }
      return [];
    });
    if (found.size !== product.variants.length) {
      problems.push(`${product.handle}: unexpected extra variants`);
    }
    return problems;
  });
}

async function main() {
  const { values: options } = parseArgs({
    options: {
      store: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      overwrite: { type: "boolean", default: false },
    },
  });
  if (!/^[a-z0-9-]+\.myshopify\.com$/.test(options.store ?? "")) {
    throw new Error("Pass the target store: --store <name>.myshopify.com");
  }

  const { seedTag, products } = JSON.parse(
    await readFile(new URL("./data/catalog.json", import.meta.url), "utf8"),
  );
  const admin = adminClient(options.store);

  const { shop, location } = await admin(STORE_INFO);
  if (!location) throw new Error("The store has no primary location.");
  console.log(`Store: ${shop.name} (${shop.myshopifyDomain})`);
  console.log(`Location: ${location.name}\n`);
  if (shop.currencyCode !== "USD") {
    throw new Error(
      `Seed prices are in USD; this store uses ${shop.currencyCode}.`,
    );
  }

  // productSet deletes variants that aren't in its input, so never touch a
  // product this script didn't create unless told to.
  const existing = await readProducts(admin, products);
  const foreign = products.filter(
    (_, i) => existing[i] && !existing[i].tags.includes(seedTag),
  );

  products.forEach((product, i) => {
    const action = existing[i] ? "update" : "create";
    const note = foreign.includes(product)
      ? "  (not created by this script)"
      : "";
    const skus = product.variants.map(({ sku }) => sku).join(", ");
    console.log(`${action}  ${product.title}  [${skus}]${note}`);
  });

  if (foreign.length > 0 && !options.overwrite) {
    const message =
      `${foreign.length} product(s) already exist and weren't created by this script. ` +
      "Seeding would replace their variants. Use an empty store, or pass --overwrite.";
    if (!options["dry-run"]) throw new Error(message);
    console.log(`\nWould stop here: ${message}`);
  }
  if (options["dry-run"]) {
    console.log("\nDry run: nothing was changed.");
    return;
  }

  console.log();
  for (const product of products) {
    const { productSet } = await admin(PRODUCT_SET, {
      identifier: { handle: product.handle },
      input: toProductSetInput(product, seedTag, location.id),
    });
    assertNoUserErrors(productSet, `Could not seed "${product.title}"`);
    console.log(`seeded  ${product.title}`);
  }

  const mismatches = findMismatches(
    products,
    await readProducts(admin, products),
  );
  if (mismatches.length > 0) {
    throw new Error(
      `Catalog doesn't match after seeding:\n  ${mismatches.join("\n  ")}`,
    );
  }
  const variantCount = products.flatMap(({ variants }) => variants).length;
  console.log(
    `\nVerified ${products.length} products and ${variantCount} SKUs.`,
  );
}

main().catch((error) => {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
});
