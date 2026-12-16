import { execFile, type ExecFileException } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const APP_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const API_VERSION = "2026-07";

/** Runs one Admin GraphQL operation; `T` is the shape of its `data`. */
export type Admin = <T>(
  query: string,
  variables?: Record<string, unknown>,
) => Promise<T>;

export interface UserError {
  field: string[] | null;
  message: string;
}

/**
 * Returns a function that runs Admin GraphQL against `store` as this app.
 *
 * Goes through `shopify app execute`, so there are no tokens to manage and
 * mutations are only possible on dev stores. The app must be installed on the
 * store.
 */
export function adminClient(store: string | undefined): Admin {
  if (!/^[a-z0-9-]+\.myshopify\.com$/.test(store ?? "")) {
    throw new Error("Pass the target store: --store <name>.myshopify.com");
  }

  return async function admin<T>(
    query: string,
    variables: Record<string, unknown> = {},
  ): Promise<T> {
    const args = ["app", "execute", "--json", "--no-input", "--path", APP_ROOT];
    args.push("--store", store as string, "--version", API_VERSION);
    args.push("--query", query, "--variables", JSON.stringify(variables));

    let stdout: string;
    try {
      ({ stdout } = await run("shopify", args, {
        maxBuffer: 64 * 1024 * 1024,
      }));
    } catch (error) {
      const detail = [
        (error as ExecFileException).stdout,
        (error as ExecFileException).stderr,
      ]
        .filter(Boolean)
        .join("\n");
      throw new Error(
        `shopify app execute failed:\n${detail || (error as ExecFileException).message}`,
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
export function assertNoUserErrors(
  payload: { userErrors: UserError[] },
  context: string,
): void {
  if (payload.userErrors.length === 0) return;
  const lines = payload.userErrors.map(
    ({ field, message }) => `  ${field?.join(".") ?? "-"}: ${message}`,
  );
  throw new Error(`${context}:\n${lines.join("\n")}`);
}
