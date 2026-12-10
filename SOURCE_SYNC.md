# Source synchronization

Reviewed on 2026-12-10 against getmcpads source revision `c1b22d03`. The previous review used revision `3e1c2c8`.

## Synchronized in 1.2.0

- Custom audiences: the reviewed specs gain `list_custom_audiences`, `get_custom_audience`, `list_custom_audience_targeted` and `create_custom_audience` from X's official Ads MCP. `x_ads_update_custom_audience_users` adds or removes customer list members on the Ads API endpoint the MCP lacks, after checking that the list is a CRM list of the configured account. Plain emails and phones are hashed with SHA-256 before any request.
- Deletions the official MCP lacks: `x_ads_delete_campaign`, `x_ads_delete_line_item` and `x_ads_delete_promoted_post`. Each reads the entity in the account first, refuses one that is missing or already deleted, and turns X's 403 into the place to delete it in X Ads Manager.
- Users: `x_ads_list_promotable_users` (Ads API, `ads.read`) and `x_ads_lookup_users` (X API v2, `users.read` and `tweet.read`, refused locally without them).
- Conclusive outcomes: X's validation envelope on a write is `outcome: "rejected"`; HTTP 429, a relayed 429 and TOO_MANY_REQUESTS are `outcome: "rate_limited"` with `retryAt` from X's rate headers. Renames use the same path.
- Funding instruments: X's placeholder instrument with no payment method is flagged.
- Media: per-type limits (5 MB, 15 MB, 16 MiB), 4 MiB segments, `amplify_video` for videos, 429 on the first request as rate limited, a validator that no longer overflows on large inputs, and `ready`/`failed` on the upload status.
- Write previews name the effect of deletions and activations.

## Synchronized in 1.1.0

- `958ba80` (2026-10-21), dedicated rename tools: adds `x_ads_rename_campaign` and `x_ads_rename_line_item`. They call X's `update_campaign` and `update_line_item` with the name alone, so a rename cannot pause, move or re-budget anything. The standalone version keeps this repository's preview contract (`applied: false`, `action`, `account_id`, `parameters`) and adds the gateway's `change` object.

## Adapted for the standalone server

- New endpoints are declared in `src/hosts.ts` (`X_ADS_API_URL`, `X_USERS_URL`) and every new request refuses redirects and has a timeout.
- The gateway's rate-limit answer carries `_meta` for its Launcher. Here the same facts (`outcome: "rate_limited"`, `retryAt`, `retrySafe: true`) are in the result only.
- Account and scope messages name `X_ADS_ACCOUNT_IDS` and `X_ADS_SCOPES` instead of hosted source settings.

## Not synchronized

- Revision `c1b22d03`: the card description that plans two Launcher launches for a card carrying its own ad ID, the list form of `media_keys` that Launcher graphs bind, and the optional ignored `account_id` on tools without an account serve hosted flows and are left out. Plan changes and tool-size documentation are hosted-only.
- `1b2ad2f` (2026-09-21) and `94291d9` (2026-09-22) add `alert-catalog.ts` for hosted X Ads monitoring.
- `568b912` (2026-09-22) adds `catalog.ts`, the reporting catalog behind hosted Google Sheets exports.
- The specs, the media module and the X Ads MCP client are unchanged since the previous review, apart from hosted wording. The gateway's in-memory token refresh stays out: X rotates refresh tokens, and this server accepts an access token without persisting anything.
- X documents `PUT accounts/:account_id`, but the official X Ads MCP this server calls does not expose it, so there is no account rename. Promoted posts have no name to change.

The public server remains self-contained. Hosted billing, quotas and plans, workspaces, stored account selection, token storage, creative galleries, the Launcher, alerts, Google Sheets exports, client memory, telemetry, MCP Apps UI, the Launcher protocol metadata (`_meta`) and the discovery meta-tools (`get_capabilities`, `describe_tool`, `run_tool`) stay hosted-only. Existing standalone protections and public features newer than the hosted source are retained.

Validation uses synthetic data. No live advertising write is required by the test suite. The generated server-card.json is the source of truth for this revision's tool schemas.

Maintainer: the getmcpads team. Contact: hello@getmcpads.com.
