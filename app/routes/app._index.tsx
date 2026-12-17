import { Fragment, Suspense, useEffect, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { Await, useFetcher, useLoaderData, useRevalidator } from "react-router";
import type { SavedExport } from "@prisma/client";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import {
  latestExport,
  startExport,
  type BulkExport,
} from "../returns-export/bulk.server";
import {
  latestSavedExport,
  readSavedRows,
} from "../returns-export/save.server";
import { summarize, type ExportSummary } from "../returns-export/summary";

const POLL_MS = 2000;
/** How long after Shopify finishes to wait for the file to reach S3. */
const SAVE_TIMEOUT_MS = 60_000;

type ExportState =
  | { step: "idle" | "running" | "saving" | "notSaved" }
  | { step: "failed"; reason: string };

function exportState(
  latest: BulkExport | null,
  savedId: string | undefined,
): ExportState {
  if (!latest || latest.id === savedId) return { step: "idle" };
  switch (latest.status) {
    case "CREATED":
    case "RUNNING":
    case "CANCELING":
      return { step: "running" };
    case "COMPLETED": {
      const finishedAt = Date.parse(latest.completedAt ?? latest.createdAt);
      const isLate = Date.now() - finishedAt > SAVE_TIMEOUT_MS;
      return { step: isLate ? "notSaved" : "saving" };
    }
    default:
      return { step: "failed", reason: latest.errorCode ?? latest.status };
  }
}

/** Returns null if the file can't be read, so the rest of the page still works. */
async function savedSummary(saved: SavedExport): Promise<ExportSummary | null> {
  try {
    return summarize(await readSavedRows(saved));
  } catch (error) {
    console.error(`Couldn't read ${saved.key} from S3:`, error);
    return null;
  }
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  // Ask Shopify first: an export saved in between then still counts as saved.
  const latest = await latestExport(admin);
  const saved = await latestSavedExport(session.shop);
  const state = exportState(latest, saved?.operationId);
  const visible = saved && !saved.hiddenAt ? saved : null;
  return {
    state,
    saved: visible && {
      completedAt: visible.completedAt.toISOString(),
      orderCount: visible.orderCount,
      rowCount: visible.rowCount,
    },
    // Skipped during an export, when the page polls and hides the summary. Not
    // awaited, so a slow read from S3 doesn't hold up the export controls.
    summary: visible && !isInProgress(state) ? savedSummary(visible) : null,
  };
};

function isInProgress({ step }: ExportState) {
  return step === "running" || step === "saving";
}

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  return { error: await startExport(admin) };
};

/** Uses a fixed format because the server and browser locales can differ. */
function formatUtc(timestamp: string) {
  return `${timestamp.slice(0, 16).replace("T", " ")} UTC`;
}

function SummaryUnavailable() {
  return (
    <s-banner heading="The saved file couldn't be read" tone="warning">
      You can still start an export. Check the app&apos;s logs, then refresh the
      page.
    </s-banner>
  );
}

/** Polaris backgrounds are all pale grays, too faint for a chart's bars. */
const BAR_STYLE = { height: 16, borderRadius: 4, background: "#2a78d6" };

function SummaryCharts({ products, notes }: ExportSummary) {
  if (products.length === 0) {
    return <s-paragraph>The saved file has no items.</s-paragraph>;
  }
  return (
    <s-stack direction="block" gap="large">
      <s-stack direction="block" gap="base">
        <s-heading>Return rate by product</s-heading>
        <s-grid
          gridTemplateColumns="auto 1fr auto"
          gap="small base"
          alignItems="center"
        >
          {products.map(({ product, ordered, returned, rate }, index) => {
            const percent = Math.round(rate * 100);
            return (
              <Fragment key={index}>
                <s-text>{product}</s-text>
                <s-box background="subdued" borderRadius="small">
                  <div style={{ ...BAR_STYLE, width: `${percent}%` }} />
                </s-box>
                <s-text fontVariantNumeric="tabular-nums">
                  {percent}%, {returned} of {ordered}
                </s-text>
              </Fragment>
            );
          })}
        </s-grid>
      </s-stack>

      {notes.length > 0 && (
        <s-stack direction="block" gap="base">
          <s-heading>What customers wrote</s-heading>
          {notes.map(({ product, reasonCode, note }, index) => (
            <s-stack key={index} direction="block" gap="small-300">
              <s-stack direction="inline" gap="small" alignItems="center">
                <s-text type="strong">{product}</s-text>
                <s-badge>{reasonCode}</s-badge>
              </s-stack>
              <s-paragraph>“{note}”</s-paragraph>
            </s-stack>
          ))}
        </s-stack>
      )}
    </s-stack>
  );
}

export default function Index() {
  const { state, saved, summary } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const { revalidate, state: revalidatorState } = useRevalidator();
  const shopify = useAppBridge();
  const [isDownloading, setIsDownloading] = useState(false);

  const inProgress = isInProgress(state);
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
      if (!response.ok) throw new Error("The download link couldn't be made.");
      const { url } = await response.json();
      window.open(url, "_blank", "noopener");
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
            Saves a file to S3 with one row for each item ordered, including
            what was paid and, if it was returned, when and why.
          </s-paragraph>

          {fetcher.data?.error && (
            <s-banner heading="The export didn't start" tone="critical">
              {fetcher.data.error}
            </s-banner>
          )}
          {state.step === "failed" && !isExporting && (
            <s-banner heading="The last export didn't finish" tone="critical">
              Shopify reported {state.reason}. Try starting it again.
            </s-banner>
          )}
          {state.step === "notSaved" && !isExporting && (
            <s-banner heading="The last export wasn't saved" tone="critical">
              Shopify finished it, but the file didn&apos;t reach S3. Check the
              app&apos;s logs, then start it again.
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
            {saved && !isExporting && (
              <s-button onClick={download} loading={isDownloading}>
                Download latest
              </s-button>
            )}
          </s-stack>

          {isExporting && (
            <s-paragraph>
              {state.step === "saving" ? "Saving to S3…" : "Export running…"}
            </s-paragraph>
          )}
          {saved && !isExporting && (
            <s-paragraph>
              Last saved {formatUtc(saved.completedAt)}: {saved.rowCount} items
              from {saved.orderCount} orders.
            </s-paragraph>
          )}
        </s-stack>
      </s-section>

      {summary && !isExporting && (
        <s-section heading="What's in the export">
          <s-stack direction="block" gap="base">
            <s-paragraph color="subdued">
              Read from the latest file saved in S3.
            </s-paragraph>
            <Suspense
              fallback={<s-paragraph>Reading the saved file…</s-paragraph>}
            >
              <Await resolve={summary} errorElement={<SummaryUnavailable />}>
                {(loaded) =>
                  loaded ? (
                    <SummaryCharts {...loaded} />
                  ) : (
                    <SummaryUnavailable />
                  )
                }
              </Await>
            </Suspense>
          </s-stack>
        </s-section>
      )}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
