import { useEffect, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useFetcher, useLoaderData, useRevalidator } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import {
  latestExport,
  startExport,
  type BulkExport,
} from "../returns-export/bulk.server";

const POLL_MS = 2000;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const latest = await latestExport(admin);
  if (!latest) return { latest: null };

  // The file's URL needs no login, so it stays on the server.
  const { id, status, errorCode, createdAt, completedAt, rootObjectCount } =
    latest;
  return {
    latest: { id, status, errorCode, createdAt, completedAt, rootObjectCount },
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  return { error: await startExport(admin) };
};

function isInProgress(status: BulkExport["status"] | undefined) {
  return status === "CREATED" || status === "RUNNING" || status === "CANCELING";
}

export default function Index() {
  const { latest } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const { revalidate, state: revalidatorState } = useRevalidator();
  const shopify = useAppBridge();
  const [isDownloading, setIsDownloading] = useState(false);

  const inProgress = isInProgress(latest?.status);
  const isExporting = fetcher.state !== "idle" || inProgress;

  // Wait for each check to finish before scheduling the next.
  useEffect(() => {
    if (!inProgress || revalidatorState !== "idle") return;
    const timer = setTimeout(revalidate, POLL_MS);
    return () => clearTimeout(timer);
  }, [inProgress, revalidatorState, revalidate]);

  const startNewExport = () => fetcher.submit({}, { method: "POST" });

  const download = async () => {
    setIsDownloading(true);
    try {
      // App Bridge adds the session token to fetch, which a plain link lacks.
      const response = await fetch("/app/export");
      if (!response.ok) throw new Error(await response.text());
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `returns-export-${latest?.createdAt.slice(0, 10)}.jsonl`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      shopify.toast.show(
        error instanceof Error ? error.message : "Download failed",
        { isError: true },
      );
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <s-page heading="Returns export">
      <s-section heading="Export order and return data">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            Creates a file with one row for each item ordered, including what
            was paid and, if it was returned, when and why.
          </s-paragraph>

          {fetcher.data?.error && (
            <s-banner heading="The export didn't start" tone="critical">
              {fetcher.data.error}
            </s-banner>
          )}

          <s-stack direction="inline" gap="base">
            <s-button
              variant="primary"
              onClick={startNewExport}
              loading={isExporting}
            >
              Start export
            </s-button>
            {latest?.status === "COMPLETED" && !isExporting && (
              <s-button onClick={download} loading={isDownloading}>
                Download latest
              </s-button>
            )}
          </s-stack>

          {latest && <ExportStatus latest={latest} />}
        </s-stack>
      </s-section>
    </s-page>
  );
}

/** Uses a fixed format because the server and browser locales can differ. */
function formatUtc(timestamp: string) {
  return `${timestamp.slice(0, 16).replace("T", " ")} UTC`;
}

function ExportStatus({ latest }: { latest: Omit<BulkExport, "url"> }) {
  if (isInProgress(latest.status)) {
    return <s-paragraph>Export running…</s-paragraph>;
  }
  if (latest.status === "COMPLETED") {
    return (
      <s-paragraph>
        Last export finished {formatUtc(latest.completedAt ?? latest.createdAt)}{" "}
        with {latest.rootObjectCount} orders.
      </s-paragraph>
    );
  }
  return (
    <s-banner heading="The last export didn't finish" tone="critical">
      Status: {latest.status.toLowerCase()}
      {latest.errorCode && ` (${latest.errorCode})`}. Try starting it again.
    </s-banner>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
