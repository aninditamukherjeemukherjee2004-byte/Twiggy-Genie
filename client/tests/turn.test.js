import { describe, expect, it, vi, afterEach } from "vitest";
import {
  canApprove,
  typedApproval,
  hasAddress,
  nextOrderPollDelay,
  ORDER_STEPS,
  updateReply,
  runTurn,
} from "../src/features/chat/turn.js";

describe("Genie replies", () => {
  it("keeps every restaurant, dish and original context through the final message", () => {
    const restaurants = [
      { name: "Cafe", dishes: Array.from({ length: 8 }, (_, i) => ({ dish_id: String(i) })) },
      { name: "Bistro", dishes: [{ dish_id: "9" }] },
    ];
    const reply = updateReply({ tools: [] }, "snapshot", {
      kind: "search",
      result: { restaurants, context_id: "query1" },
    });
    const result = updateReply(reply, "message", {
      text: "Found options",
      selected_evidence_ids: ["abc"],
    });
    expect(result).toMatchObject({ restaurants, selected: ["abc"], context: "query1" });
  });
  it("keeps a single restaurant menu in the same format", () => {
    const menu = { restaurant_id: "R1", dishes: [] };
    expect(updateReply({}, "snapshot", { kind: "menu", result: menu }).restaurants).toEqual([menu]);
  });
  it("discards approvals on a stream error", () => {
    expect(updateReply({ action: {} }, "error", { safe_message: "Expired" })).toMatchObject({
      error: "Expired",
      action: null,
    });
  });
});

describe("checkout", () => {
  const user = { address: "Flat 3, Test Street" };
  const cart = { cart_version: 3, draft_id: "a", can_preview: true };
  const preview = { cart, expires_at: "2030-01-01T00:00:00Z" };
  const action = { pending_action_id: "p", kind: "approval" };
  const now = Date.parse("2029-01-01T00:00:00Z");
  it("binds a typed yes only to the latest active approval or challenge", () => {
    const reply = { id: "turn", action };
    expect(typedApproval(" YES ", reply, "turn", false)).toBe(true);
    expect(typedApproval("yes", { ...reply, action: { kind: "challenge" } }, "turn", false)).toBe(
      true
    );
    expect(typedApproval("yes", undefined, null, false)).toBe(false);
    expect(typedApproval("yes", reply, "old", false)).toBe(false);
    expect(typedApproval("yes", reply, "turn", true)).toBe(false);
    expect(typedApproval("yes but wait", reply, "turn", false)).toBe(false);
  });
  it("requires a delivery address even when a typed message triggered checkout", () => {
    for (const address of [undefined, " ", " City centre ", "CITY CENTRE"]) {
      expect(hasAddress({ address })).toBe(false);
      expect(canApprove({ address }, cart, preview, action, now)).toBe(false);
    }
    expect(canApprove(user, cart, preview, action, now)).toBe(true);
  });
  it("rejects stale previews, cart edits, rotated drafts and expired second approvals", () => {
    for (const edit of [{ cart_version: 4 }, { draft_id: "b" }, { can_preview: false }]) {
      expect(canApprove(user, { ...cart, ...edit }, preview, action, now)).toBe(false);
    }
    expect(canApprove(user, cart, preview, action, Date.parse(preview.expires_at))).toBe(false);
    expect(
      canApprove(user, cart, preview, { ...action, challenge: { expires_at: "2028-01-01" } }, now)
    ).toBe(false);
  });
});

describe("stream recovery", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("replays only missing events without sending a second write", async () => {
    const receipt = { sequence: 1, event_type: "turn_receipt", payload: { conversation_id: "c" } };
    const request = vi
      .fn()
      .mockResolvedValueOnce(new Response("data: " + JSON.stringify(receipt) + "\n\n"))
      .mockResolvedValueOnce(
        Response.json({
          events: [
            receipt,
            { sequence: 2, eventType: "message", payload: { text: "Recovered" } },
            { sequence: 3, eventType: "done", payload: { turn_version: 1 } },
          ],
        })
      );
    vi.stubGlobal("fetch", request);
    const onEvent = vi.fn();
    await runTurn({ body: { turn_id: "t", message: "Dosa" }, onEvent });
    expect(request.mock.calls[1][0]).toMatch(/conversations\/c\/turns\/t\?after_sequence=1$/);
    expect(request.mock.calls.map((call) => call[1].method)).toEqual(["POST", "GET"]);
    expect(onEvent.mock.calls.map((call) => call[0])).toEqual(["turn_receipt", "message", "done"]);
  });
  it("does not resend a turn when disconnected before the receipt", async () => {
    const request = vi.fn().mockResolvedValueOnce(new Response(""));
    vi.stubGlobal("fetch", request);
    await expect(runTurn({ body: { turn_id: "t" }, onEvent: vi.fn() })).rejects.toThrow(
      "interrupted"
    );
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("order lifecycle polling", () => {
  it("exposes the 5-stage simulator sequence and polls only while orders are active", () => {
    expect(ORDER_STEPS.map(([code]) => code)).toEqual([
      "PLACED",
      "ACCEPTED",
      "PREPARING",
      "OUT_FOR_DELIVERY",
      "DELIVERED",
    ]);
    expect(nextOrderPollDelay([])).toBeNull();
    expect(nextOrderPollDelay([{ status: "DELIVERED" }, { status: "CANCELLED" }])).toBeNull();

    const now = Date.parse("2026-12-26T00:00:00.000Z");
    expect(
      nextOrderPollDelay(
        [{ status: "PLACED", next_transition_at: "2026-12-26T00:00:01.000Z" }],
        now
      )
    ).toBe(1250);
    expect(
      nextOrderPollDelay(
        [{ status: "PREPARING", next_transition_at: "2026-12-26T00:00:15.000Z" }],
        now
      )
    ).toBe(2500);
  });
});
