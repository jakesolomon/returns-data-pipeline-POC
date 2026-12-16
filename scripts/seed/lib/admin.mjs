import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const APP_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const API_VERSION = "2026-07";

/**
 * Returns a function that runs Admin GraphQL against `store` as this app.
 *
 * Goes through `shopify app execute`, so there are no tokens to manage and
 * mutations are only possible on dev stores. The app must be installed on the
 * store.
 */
export function adminClient(store) {
  return async function admin(query, variables = {}) {
    const args = ["app", "execute", "--json", "--no-input", "--path", APP_ROOT];
    args.push("--store", store, "--version", API_VERSION);
    args.push("--query", query, "--variables", JSON.stringify(variables));

    let stdout;
    try {
      ({ stdout } = await run("shopify", args, {
        maxBuffer: 64 * 1024 * 1024,
      }));
    } catch (error) {
      const detail = [error.stdout, error.stderr].filter(Boolean).join("\n");
      throw new Error(
        `shopify app execute failed:\n${detail || error.message}`,
      );
    }

    const result = JSON.parse(stdout);
    if (!result.data) {
      throw new Error(`Admin API returned no data:\n${stdout}`);
    }
    return result.data;
  };
}

/** Throws if a mutation payload reported userErrors. */
export function assertNoUserErrors(payload, context) {
  if (payload.userErrors.length === 0) return;
  const lines = payload.userErrors.map(
    ({ field, message }) => `  ${field?.join(".") ?? "-"}: ${message}`,
  );
  throw new Error(`${context}:\n${lines.join("\n")}`);
}
