# Changelog

## 1.2.0 - 2026-12-10 - Audiences, deletions, promotable users and conclusive refusals
- Add `x_ads_list_custom_audiences`, `x_ads_get_custom_audience` and `x_ads_list_custom_audience_targeted`, read through X's official Ads MCP.
- Add `x_ads_create_custom_audience` and `x_ads_update_custom_audience_users`: create an empty customer list, then add or remove up to 2,500 people per batch from plain emails and phones, hashed with SHA-256 before any request, or from digests. Raw values are never sent, returned or logged.
- Add `x_ads_delete_campaign`, `x_ads_delete_line_item` and `x_ads_delete_promoted_post`. Each reads the entity in the configured account first, previews it and deletes only with `confirm: true`. A 403 from X says to delete it in X Ads Manager instead.
- Add `x_ads_list_promotable_users` (the `as_user_id` and `FOLLOWERS_OF_USER` values of the account) and `x_ads_lookup_users` (handles to user IDs, with `users.read` and `tweet.read`).
- A write X refuses with its own validation error now answers `outcome: "rejected"`. An HTTP 429 or a rate-limit refusal relayed by X answers `outcome: "rate_limited"` with `retryAt`. Neither applied anything.
- `x_ads_list_funding_instruments` flags X's placeholder instrument that has no payment method with `payment_method_missing: true` and a warning: campaigns billed to it read as running and deliver nothing.
- `x_ads_upload_media` takes images up to 5 MB, GIFs up to 15 MB and MP4 videos up to 16 MiB, sends 4 MiB segments, uses X's `amplify_video` category for ad videos and answers a first-request 429 as rate limited. Very large base64 inputs no longer overflow the validator.
- `x_ads_get_media_upload_status` adds `ready` and `failed`. Images need no processing.
- Write previews name the effect: deletions are permanent, activations can spend.
- Declare the X Ads API and X API v2 user endpoints in `src/hosts.ts`.
- Update the lockfile to `hono` 4.13.24, `@hono/node-server` 2.1.11 and `cross-spawn` 7.1.2, which fix the advisories GHSA-ghv9-86vm-4v8m, GHSA-jpvv-r467-5p4w and GHSA-4m76-xfj5-7975 among others. `npm audit --omit=dev` reports no vulnerability again.

## 1.1.2 - 2026-11-08 - Maintainer metadata update
- List the getmcpads team as maintainer in `package.json`, the README and `SOURCE_SYNC.md`.
- No change to tools, parameters, descriptions or runtime behaviour.

## 1.1.1 - 2026-10-26 - Zod 4 security update
- Update `zod` to 4.6.7. Every Zod release before 4.6.6 is covered by the high-severity advisory GHSA-mrhx-c7xc-m3w5: validating an oversized constrained collection can exhaust memory, and no Zod 3 release carries the fix. `npm audit --omit=dev` reports no vulnerability again.
- Keep the Zod 3 validation behaviour. A parameter default is still validated and completed before use, so an omitted object must still supply its required fields.
- Keep each parameter's own description when the parameter is optional or has a default. Zod 4 stores a description on the wrapped schema only, so the shared fallback description could otherwise replace it.
- Tool names, parameters and descriptions published over MCP are unchanged. `server-card.json` is regenerated with Zod 4's JSON Schema output, which spells some constraints differently.

## 1.1.0 - 2026-10-23 - Campaign and line item rename
- Add `x_ads_rename_campaign` and `x_ads_rename_line_item`. Each previews by default, checks the account allowlist and the `ads.write` scope, then sends only `account_id`, the entity ID and `name` to X's `update_campaign` or `update_line_item`.
- Declare both X endpoints in `src/hosts.ts`. New tests fail on a fetch without redirect handling or a timeout, and on any other host in `src/`.
- Add `test/readme-accuracy.test.mjs`: every tool and the `x-ads://guide` resource are cited in the README, nothing else is, the counts match the code, and published prose has no em dash.
- Update `@modelcontextprotocol/sdk` to 1.32.1 and regenerate `package-lock.json`. Require Node.js 22.23.4, 24.22.1, 26.12.1 or newer, and warn on stderr at startup on an older release. CI covers Node 22, 24 and 26.
- Publish from a version tag with the new `release.yml`: npm with provenance, the GitHub release, then the MCP Registry. Dependabot now proposes weekly npm and monthly GitHub Actions updates.

## 1.0.1 - 2026-09-23 - Public repository restored
- Restore public source hosting under the get-mcp-ads GitHub organization.
- Update repository and support links while preserving npm package and MCP registry names.
- No changes to platform tools or credential requirements.

## 1.0.0 - 2026-09-20 - First standalone release
- Create the first runnable standalone server using the reviewed native tool subset.
- Require explicit account IDs, default to read-only, preview writes and preserve native pagination.
- Use fixed X endpoints, bounded responses, timeouts and credential redaction without automatic write retries.
- Require Node.js 22.12 or newer and check Node 22/24 in CI.
- Update vulnerable dependencies and regenerate the MCP catalog.
- No hosted creative UI or MCP Apps integrations.
