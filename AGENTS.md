# Shopify app development

This app is built on Shopify's React Router app template. See the [README](README.md) for setup, seed scripts, project structure and design decisions. For framework details, use the Shopify Dev MCP or the [upstream template README](https://github.com/Shopify/shopify-app-template-react-router#readme), which may be newer than the version used here.

Use the [Shopify AI Toolkit](https://shopify.dev/docs/apps/build/ai-toolkit) for all Shopify API and platform work. If missing, install it in the agent host per that page (or `npx skills add Shopify/shopify-ai-toolkit --list` for skill-compatible hosts) — do not add tooling to this repo.

## Framework rules

- The app is embedded in the Shopify admin, and the wrong navigation method loses the session:
  - Link with `Link` from `react-router`, not `<a>`.
  - Redirect with the `redirect` returned by `authenticate.admin`, not the one from `react-router`.
  - Submit forms with `useSubmit` or `useFetcher` from `react-router`.
- Declare webhooks in `shopify.app.toml`, not in an `afterAuth` hook. Shopify syncs the file on every deploy, while `afterAuth` subscriptions can go stale.
- `admin` is undefined in webhook handlers when the event was triggered from the Shopify CLI, because the CLI uses a shop that doesn't exist. This is expected.
