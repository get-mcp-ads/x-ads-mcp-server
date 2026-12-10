import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { collect } from "./catalogue";
import { xRetryAfterSeconds } from "../../src/client.js";
const config = { accessToken: "private-test-token", allowedAccountIds: ["abc123"], scope: "ads.read ads.write media.write offline.access" };
const tool = (name: string, cfg = config) => collect("x_ads", cfg).find(t => t.name === `x_ads_${name}`)!;
const data = (result: any) => JSON.parse(result.content[0].text);
const reply = (value: unknown, isError = false) => new Response(`event: message\r\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify(value) }], isError } })}\r\n\r\n`, { headers: { "content-type": "text/event-stream" } });
const sha = (v: string) => createHash("sha256").update(v).digest("hex");
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("X Ads refusals and rate limits", () => {
  it("reports X's validation envelope as a conclusive refusal", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply({ errors: [{ code: "INVALID_PARAMETER", message: "Objective not allowed." }], request: { params: {} } }, true)));
    const result: any = await tool("create_campaign").handler({ account_id: "abc123", funding_instrument_id: "f1", name: "Test", confirm: true });
    expect(result.isError).toBe(true);
    expect(data(result)).toMatchObject({ applied: false, outcome: "rejected", error: "Objective not allowed." });
  });
  it("leaves transient error codes uncertain", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply({ errors: [{ code: "SERVICE_UNAVAILABLE", message: "Try later." }] }, true)));
    const result: any = await tool("update_campaign").handler({ account_id: "abc123", campaign_id: "c1", entity_status: "PAUSED", confirm: true });
    expect(data(result).outcome).toBeUndefined();
  });
  it("turns an HTTP 429 or a relayed rate refusal into rate_limited with a retry time", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("", { status: 429, headers: { "retry-after": "120" } })); vi.stubGlobal("fetch", fetcher);
    const first = data(await tool("rename_campaign").handler({ account_id: "abc123", campaign_id: "c1", name: "New", confirm: true }));
    expect(first).toMatchObject({ applied: false, outcome: "rate_limited", retrySafe: true });
    expect(Date.parse(first.retryAt) - Date.now()).toBeGreaterThan(100_000);
    fetcher.mockResolvedValue(reply({ errors: [{ code: "TOO_MANY_REQUESTS", message: "Slow down." }] }, true));
    expect(data(await tool("activate_campaign").handler({ account_id: "abc123", campaign_id: "c1", confirm: true })).outcome).toBe("rate_limited");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("bounds retry delays from X headers", () => {
    const now = Date.parse("2026-12-10T00:00:00Z");
    expect(xRetryAfterSeconds(new Headers({ "x-rate-limit-reset": String(now / 1000 + 300) }), now)).toBe(300);
    expect(xRetryAfterSeconds(new Headers({ "retry-after": "1" }), now)).toBe(5);
    expect(xRetryAfterSeconds(new Headers({ "retry-after": "99999" }), now)).toBe(3600);
    expect(xRetryAfterSeconds(null, now)).toBe(60);
  });
  it("flags the funding instrument without a payment method", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply({ data: [{ id: "f1", description: "(no payment method has been set up yet)", able_to_fund: true }, { id: "f2", description: "Card ending 0000" }] })));
    const result = data(await tool("list_funding_instruments").handler({ account_id: "abc123" }));
    expect(result.data[0].payment_method_missing).toBe(true);
    expect(result.data[1].payment_method_missing).toBeUndefined();
    expect(result.warning).toContain("no payment method");
  });
  it("names the effect of a deletion preview", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    expect(data(await tool("delete_card").handler({ account_id: "abc123", card_id: "k1" })).message).toContain("permanent");
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("X Ads deletions", () => {
  it("reads ownership, previews, then deletes once on the fixed host", async () => {
    const fetcher = vi.fn().mockResolvedValue(reply({ data: { id: "c1", name: "Spring", entity_status: "PAUSED" } })); vi.stubGlobal("fetch", fetcher);
    const preview = data(await tool("delete_campaign").handler({ account_id: "abc123", campaign_id: "c1" }));
    expect(preview).toMatchObject({ applied: false, permanent: true, deletes: { id: "c1", name: "Spring" } });
    expect(fetcher).toHaveBeenCalledTimes(1);
    fetcher.mockResolvedValueOnce(reply({ data: { id: "c1", name: "Spring", entity_status: "PAUSED" } })).mockResolvedValueOnce(new Response(JSON.stringify({ data: { id: "c1", deleted: true } })));
    const done = data(await tool("delete_campaign").handler({ account_id: "abc123", campaign_id: "c1", confirm: true }));
    expect(done).toMatchObject({ applied: true, verification: { confirmed: true } });
    const [url, init] = fetcher.mock.calls[2];
    expect(url).toBe("https://ads-api.x.com/12/accounts/abc123/campaigns/c1");
    expect(init).toMatchObject({ method: "DELETE", redirect: "error" });
  });
  it("refuses an entity X does not return or already deleted, without a DELETE", async () => {
    const fetcher = vi.fn().mockResolvedValue(reply({ data: { id: "c1", deleted: true } })); vi.stubGlobal("fetch", fetcher);
    expect(data(await tool("delete_campaign").handler({ account_id: "abc123", campaign_id: "c1", confirm: true })).outcome).toBe("rejected");
    fetcher.mockResolvedValue(reply({ data: { id: "other" } }));
    expect(data(await tool("delete_line_item").handler({ account_id: "abc123", line_item_id: "l1", confirm: true })).outcome).toBe("rejected");
    expect(fetcher).toHaveBeenCalledTimes(2);
    await expect(tool("delete_campaign").handler({ account_id: "other", campaign_id: "c1" })).rejects.toThrow("not selected");
  });
  it("answers a 403 with where to delete by hand, and a 5xx as uncertain", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(reply({ data: { id: "p1", line_item_id: "l1" } })).mockResolvedValueOnce(new Response("{}", { status: 403 })); vi.stubGlobal("fetch", fetcher);
    const refused = data(await tool("delete_promoted_post").handler({ account_id: "abc123", promoted_tweet_id: "p1", confirm: true }));
    expect(refused).toMatchObject({ applied: false, outcome: "rejected", manual: { where: "X Ads Manager > Creatives > Posts" } });
    fetcher.mockResolvedValueOnce(reply({ data: { id: "p1" } })).mockResolvedValueOnce(new Response("", { status: 502 }));
    expect(data(await tool("delete_promoted_post").handler({ account_id: "abc123", promoted_tweet_id: "p1", confirm: true }))).toMatchObject({ applied: null, outcome: "verify_before_retry" });
  });
});

describe("X Ads customer list members", () => {
  const members = [{ email: " Person@Example.com " }, { phone: "+1 (555) 010-0000" }, { emailSha256: sha("other@example.com") }];
  it("hashes plain values before any request and previews counts only", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const preview = data(await tool("update_custom_audience_users").handler({ account_id: "abc123", custom_audience_id: "ca1", members }));
    expect(preview).toMatchObject({ applied: false, members: 3, emails: 2, phones: 1 });
    expect(JSON.stringify(preview)).not.toContain("example.com");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("checks the list type, then sends digests to the members endpoint", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(reply({ data: { id: "ca1", audience_type: "CRM" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { success_count: 3, total_count: 3 } })))
      .mockResolvedValueOnce(reply({ data: { id: "ca1", audience_type: "CRM", targetable: false } }));
    vi.stubGlobal("fetch", fetcher);
    const result = data(await tool("update_custom_audience_users").handler({ account_id: "abc123", custom_audience_id: "ca1", members, confirm: true }));
    expect(result).toMatchObject({ applied: true, result: { success_count: 3, total_count: 3 }, audience: { id: "ca1", targetable: false } });
    const [url, init] = fetcher.mock.calls[1];
    expect(url).toBe("https://ads-api.x.com/12/accounts/abc123/custom_audiences/ca1/users");
    const sent = init.body as string;
    expect(sent).toContain(sha("person@example.com"));
    expect(sent).toContain(sha("+15550100000"));
    expect(sent).not.toContain("example.com\"");
    expect(JSON.parse(sent)[0].operation_type).toBe("Update");
  });
  it("refuses a list that is not a customer list, and a partial batch", async () => {
    const fetcher = vi.fn().mockResolvedValue(reply({ data: { id: "ca1", audience_type: "WEB" } })); vi.stubGlobal("fetch", fetcher);
    expect(data(await tool("update_custom_audience_users").handler({ account_id: "abc123", custom_audience_id: "ca1", members, confirm: true })).outcome).toBe("not_applied");
    expect(fetcher).toHaveBeenCalledTimes(1);
    fetcher.mockReset();
    fetcher.mockResolvedValueOnce(reply({ data: { id: "ca1", audience_type: "CRM" } })).mockResolvedValueOnce(new Response(JSON.stringify({ data: { success_count: 2, total_count: 3 } })));
    expect(data(await tool("update_custom_audience_users").handler({ account_id: "abc123", custom_audience_id: "ca1", members, confirm: true }))).toMatchObject({ applied: false, outcome: "unknown" });
  });
  it("refuses a local phone number without its country code", async () => {
    vi.stubGlobal("fetch", vi.fn());
    await expect(tool("update_custom_audience_users").handler({ account_id: "abc123", custom_audience_id: "ca1", members: [{ phone: "5550100000" }] })).rejects.toThrow("international format");
  });
});

describe("X Ads users", () => {
  it("lists promotable users and adds usernames when the token can read users", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: "pu1", user_id: "1001", promotable_user_type: "FULL" }, { id: "pu2", user_id: "1002", deleted: true }], next_cursor: null })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: "1001", username: "example_brand", name: "Example" }] })));
    vi.stubGlobal("fetch", fetcher);
    const result = data(await tool("list_promotable_users", { ...config, scope: `${config.scope} users.read tweet.read` }).handler({ account_id: "abc123" }));
    expect(result.data).toEqual([{ id: "pu1", user_id: "1001", promotable_user_type: "FULL", username: "example_brand", name: "Example" }]);
    expect(fetcher.mock.calls[0][0]).toBe("https://ads-api.x.com/12/accounts/abc123/promotable_users");
    expect(fetcher.mock.calls[1][0]).toBe("https://api.x.com/2/users?ids=1001&user.fields=protected");
  });
  it("says what to use instead when the token cannot look up handles", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const result: any = await tool("lookup_users").handler({ usernames: ["@example_brand"] });
    expect(data(result)).toMatchObject({ outcome: "not_permitted", missing_scopes: ["users.read", "tweet.read"] });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("resolves handles and lists the ones X does not know", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [{ id: "1001", username: "Example_Brand", name: "Example" }] }))); vi.stubGlobal("fetch", fetcher);
    const result = data(await tool("lookup_users", { ...config, scope: `${config.scope} users.read tweet.read` }).handler({ usernames: ["@example_brand", "missing_one"] }));
    expect(result.data).toEqual([{ id: "1001", username: "Example_Brand", name: "Example", protected: false }]);
    expect(result.not_found).toEqual(["missing_one"]);
    await expect(tool("lookup_users").handler({ usernames: ["not a handle!"] })).rejects.toThrow();
  });
});

describe("X media uploads", () => {
  it("sends a video in 4 MiB segments with the ads video category", async () => {
    const bytes = new Uint8Array(9 * 1024 * 1024); bytes.set([0, 0, 0, 24, 102, 116, 121, 112]);
    const fetcher = vi.fn().mockImplementation(async (url: string) => new Response(JSON.stringify({ data: url.endsWith("/initialize") ? { id: "123", media_key: "7_123" } : { id: "123" } })));
    vi.stubGlobal("fetch", fetcher);
    const result: any = await tool("upload_media").handler({ account_id: "abc123", media_type: "video/mp4", media_base64: Buffer.from(bytes).toString("base64"), confirm: true });
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(fetcher.mock.calls[0][1].body).media_category).toBe("amplify_video");
    const appends = fetcher.mock.calls.filter(([url]) => String(url).endsWith("/append"));
    expect(appends.map(([, init]) => JSON.parse(init.body).segment_index)).toEqual([0, 1, 2]);
  });
  it("refuses an image above 5 MB before any request", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const png = new Uint8Array(5_000_001); png.set([137, 80, 78, 71]);
    await expect(tool("upload_media").handler({ account_id: "abc123", media_type: "image/png", media_base64: Buffer.from(png).toString("base64") })).rejects.toThrow("upload limit");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("reports ready when X returns no processing info", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: { id: "123" } }))));
    expect(data(await tool("get_media_upload_status").handler({ account_id: "abc123", media_id: "123" }))).toMatchObject({ ready: true, failed: false });
  });
});
