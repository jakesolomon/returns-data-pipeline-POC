import type { SavedExport } from "@prisma/client";
import prisma from "../db.server";
import type { BulkExport } from "./bulk.server";
import { toRows, type ExportRow } from "./rows";
import { readText, uploadJsonl } from "./storage.server";

/** For example returns-export/<shop>/2026-12-16T22-57-24Z-9046442246317.jsonl */
function fileKey(shop: string, { id, createdAt }: BulkExport): string {
  const time = createdAt.replaceAll(":", "-");
  return `returns-export/${shop}/${time}-${id.split("/").at(-1)}.jsonl`;
}

/**
 * Builds the rows of a completed export and saves them to S3. Safe to repeat:
 * saving the same export again replaces its file.
 */
export async function saveExport(
  shop: string,
  completed: BulkExport,
): Promise<void> {
  let jsonl = "";
  if (completed.url) {
    const file = await fetch(completed.url);
    if (!file.ok) {
      throw new Error(`Shopify returned ${file.status} for the export's file`);
    }
    jsonl = await file.text();
  }

  const rows = toRows(jsonl);
  const key = fileKey(shop, completed);
  await uploadJsonl(
    key,
    rows.map((row) => `${JSON.stringify(row)}\n`).join(""),
  );

  const saved = {
    shop,
    key,
    completedAt: new Date(completed.completedAt ?? completed.createdAt),
    orderCount: Number(completed.rootObjectCount),
    rowCount: rows.length,
  };
  await prisma.savedExport.upsert({
    where: { operationId: completed.id },
    create: { operationId: completed.id, ...saved },
    update: saved,
  });
}

export function latestSavedExport(shop: string): Promise<SavedExport | null> {
  return prisma.savedExport.findFirst({
    where: { shop },
    orderBy: { completedAt: "desc" },
  });
}

/** Reads an export's rows back from its file in S3. */
export async function readSavedRows({
  key,
}: SavedExport): Promise<ExportRow[]> {
  const jsonl = await readText(key);
  return jsonl
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as ExportRow);
}
