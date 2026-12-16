import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { latestExport } from "../returns-export/bulk.server";
import { toRows } from "../returns-export/rows";

/** Serves the latest completed export as JSONL, one row per unit ordered. */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const latest = await latestExport(admin);
  if (latest?.status !== "COMPLETED") {
    return new Response("There is no completed export.", { status: 404 });
  }

  let jsonl = "";
  if (latest.url) {
    const file = await fetch(latest.url);
    if (!file.ok) {
      return new Response(
        "Shopify no longer has this export's file. Run a new export.",
        { status: 502 },
      );
    }
    jsonl = await file.text();
  }

  const body = toRows(jsonl)
    .map((row) => `${JSON.stringify(row)}\n`)
    .join("");
  return new Response(body, {
    headers: {
      "Content-Type": "application/jsonl; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
};
