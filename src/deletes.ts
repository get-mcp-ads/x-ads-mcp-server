/** Copyright 2026 GetMCPAds. SPDX-License-Identifier: Apache-2.0 */
import { z } from "zod";
import { XAdsClient, xRateLimited, xRetryAfterSeconds } from "./client.js";
import { X_ADS_API_URL } from "./hosts.js";
import type { ToolShape } from "./tool-quality.js";
import type { XAdsConfig } from "./tools.js";

type Collector = { tool(name: string, description: string, shape: ToolShape, handler: (args: Record<string, unknown>) => Promise<unknown>): void };
type Row = Record<string, any>;
const ok = (data: unknown, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(data) }], ...(isError ? { isError: true } : {}) });
const xId = z.string().regex(/^[a-zA-Z0-9]+$/).max(64);

/**
 * Deletions the official Ads MCP lacks (it deletes cards, media library items and event tags only),
 * on the Ads API endpoints it is built on, with the same user token (ads.write):
 * DELETE /12/accounts/:account_id/campaigns/:id, /line_items/:id and /promoted_tweets/:id
 * (docs.x.com/x-ads-api/campaign-management/reference). X answers with the entity and
 * deleted:true; a deletion cannot be undone and a second one answers 404.
 */
export const X_ADS_DELETES = {
  x_ads_delete_campaign: { param: "campaign_id", read: "get_campaign", path: "campaigns", label: "campaign", manager: "Campaigns",
    description: "Permanently delete an X Ads campaign of a configured account. X cannot undo it; pausing (x_ads_update_campaign entity_status PAUSED) is the reversible choice. Ownership is read first. Preview by default; apply only after the person explicitly asked for this deletion." },
  x_ads_delete_line_item: { param: "line_item_id", read: "get_line_item", path: "line_items", label: "line item (ad group)", manager: "Campaigns, in its campaign",
    description: "Permanently delete an X Ads line item (ad group) of a configured account. X cannot undo it; pausing (x_ads_update_line_item entity_status PAUSED) is the reversible choice. Ownership is read first. Preview by default; apply only after the person explicitly asked for this deletion." },
  x_ads_delete_promoted_post: { param: "promoted_tweet_id", read: "get_promoted_post", path: "promoted_tweets", label: "promoted post association", manager: "Creatives > Posts",
    description: "Remove a promoted post from its line item (DELETE promoted_tweets): the association ID from x_ads_list_promoted_posts, not the post ID. The post itself stays on X; promoting it again creates a new association. Ownership is read first. Preview by default; apply only after the person explicitly asked." },
} as const;

/**
 * X answers 403 to these DELETE calls when the developer app has no Ads API access of its own,
 * while the official Ads MCP still works. Nothing went wrong with the entity: it is deleted by
 * hand in X Ads Manager.
 */
export function manualDeletion(label: string, manager: string): string {
  return `X does not let this connection delete a ${label}; nothing was deleted and nothing else failed. ` +
    `Delete it in X Ads Manager > ${manager}. While it stays paused it cannot spend.`;
}

/** The entity as the account-scoped Ads MCP read returns it, or why it cannot be deleted. */
async function ownedEntity(api: XAdsClient, read: string, args: Row, id: string): Promise<{ entity: Row } | { refusal: string }> {
  const result = await api.call(read, { ...args, with_deleted: true });
  let body: Row = {};
  try { body = JSON.parse(result.content[0]?.text ?? ""); } catch { body = {}; }
  const entity = body?.data;
  if (result.isError || !entity || typeof entity !== "object" || String(entity.id) !== id) return { refusal: "X did not return this entity in the selected account. Nothing was deleted." };
  if (entity.deleted === true) return { refusal: "X already lists this entity as deleted. Nothing was sent." };
  return { entity };
}

export function registerXDeletes(c: Collector, config: XAdsConfig) {
  const api = new XAdsClient(config.accessToken);
  for (const [name, spec] of Object.entries(X_ADS_DELETES)) {
    const shape: ToolShape = {
      account_id: xId.describe("X Ads account ID from X_ADS_ACCOUNT_IDS."),
      [spec.param]: xId.describe(`${spec.label[0].toUpperCase()}${spec.label.slice(1)} ID belonging to the selected X Ads account.`),
      confirm: z.boolean().prefault(false).describe("False previews only; true deletes after the person's explicit confirmation of this exact entity."),
    };
    const schema = z.object(shape).strict();
    c.tool(name, spec.description, shape, async raw => {
      const a = schema.parse(raw) as { account_id: string; confirm: boolean } & Row;
      const id = String(a[spec.param]);
      if (!config.allowedAccountIds?.includes(a.account_id)) throw new Error("This X Ads account is not selected.");
      for (const scope of ["ads.read", "ads.write"]) if (!config.scope?.split(" ").includes(scope)) throw new Error(`Authorize your X user token with ${scope} permission.`);
      const owned = await ownedEntity(api, spec.read, { account_id: a.account_id, [spec.param]: id }, id);
      if ("refusal" in owned) return ok({ applied: false, outcome: "rejected", action: name, error: owned.refusal }, true);
      const { entity } = owned;
      const summary = { id, name: entity.name ?? null, entity_status: entity.entity_status ?? null, ...(entity.line_item_id ? { line_item_id: entity.line_item_id } : {}), ...(entity.tweet_id ? { tweet_id: entity.tweet_id } : {}) };
      if (!a.confirm) return ok({ applied: false, action: name, account_id: a.account_id, deletes: summary, permanent: true,
        message: `Preview only. This permanently deletes the ${spec.label} on X. Ask the person to confirm this exact entity; repeat with confirm:true to apply.` });
      let response: Response;
      try {
        response = await fetch(`${X_ADS_API_URL}/accounts/${a.account_id}/${spec.path}/${id}`, { method: "DELETE", redirect: "error", signal: AbortSignal.timeout(25_000), headers: { Authorization: `Bearer ${config.accessToken}` } });
      } catch { return ok({ applied: null, outcome: "verify_before_retry", action: name, error: "X did not answer this deletion. Read the entity before sending it again." }, true); }
      if (response.status === 429) { await response.body?.cancel(); return xRateLimited(xRetryAfterSeconds(response.headers)); }
      let body: Row | null = null;
      try { body = JSON.parse((await response.text()).slice(0, 200_000).split(config.accessToken).join("[REDACTED]")); } catch { body = null; }
      if (!response.ok) {
        const detail = (Array.isArray(body?.errors) ? body!.errors : []).map((e: Row) => String(e?.message ?? e?.code ?? "")).filter(Boolean).join(" ").slice(0, 500);
        // X validates a request before applying it: a 4xx deleted nothing. A 5xx leaves the outcome open.
        if (response.status < 500) return ok({ applied: false, outcome: "rejected", action: name, status: response.status,
          ...(response.status === 403 ? { manual: { where: `X Ads Manager > ${spec.manager}`, entity: summary } } : {}),
          error: `${response.status === 401 ? "X Ads authorization expired or was revoked. Provide a renewed X user access token." : response.status === 403 ? manualDeletion(spec.label, spec.manager) : `X refused this deletion (HTTP ${response.status}).`}${detail && response.status !== 403 ? ` ${detail}` : ""}` }, true);
        return ok({ applied: null, outcome: "verify_before_retry", action: name, status: response.status, error: `X returned HTTP ${response.status}. Read the entity before sending the deletion again.` }, true);
      }
      return ok({ applied: true, action: name, account_id: a.account_id, deleted: summary, verification: { confirmed: body?.data?.deleted === true, source: "X DELETE response" } });
    });
  }
}
