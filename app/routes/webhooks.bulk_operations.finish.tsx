import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { findExport } from "../returns-export/bulk.server";
import { saveExport } from "../returns-export/save.server";

/**
 * Saves a finished export to S3. If this throws, Shopify sends the webhook
 * again, up to 8 times over 4 hours.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, payload, shop, topic } = await authenticate.webhook(request);
  const { admin_graphql_api_id: id, status, type } = payload;
  console.log(`Received ${topic} webhook for ${shop}: ${type} ${status}`);

  // Without a session the app was uninstalled, or the event came from the CLI.
  if (!admin || type !== "query" || status !== "completed") {
    return new Response();
  }

  // Shopify can deliver the same webhook more than once.
  const saved = await prisma.savedExport.findUnique({
    where: { operationId: id },
  });
  if (!saved) {
    const completed = await findExport(admin, id);
    if (completed) await saveExport(shop, completed);
  }
  return new Response();
};
