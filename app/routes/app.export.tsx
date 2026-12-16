import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { latestSavedExport } from "../returns-export/save.server";
import { downloadLink } from "../returns-export/storage.server";

/** Returns a short-lived link to the latest export saved in S3. */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const saved = await latestSavedExport(session.shop);
  if (!saved) {
    return new Response("There is no saved export.", { status: 404 });
  }
  return Response.json(
    { url: await downloadLink(saved.key) },
    { headers: { "Cache-Control": "no-store" } },
  );
};
