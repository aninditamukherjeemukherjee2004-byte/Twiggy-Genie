import { apiFetch, streamChat } from "../../api.js";

export const ORDER_STEPS = [
  ["PLACED", "Placed"],
  ["ACCEPTED", "Accepted"],
  ["PREPARING", "Preparing"],
  ["OUT_FOR_DELIVERY", "Out for delivery"],
  ["DELIVERED", "Delivered"],
];

const ACTIVE_ORDER_STATUSES = new Set(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"]);

export function nextOrderPollDelay(orders, now = Date.now()) {
  if (!Array.isArray(orders)) return null;
  const active = orders.filter((order) => ACTIVE_ORDER_STATUSES.has(order?.status));
  if (!active.length) return null;

  let earliest = Infinity;
  for (const order of active) {
    const ts = order.next_transition_at ? Date.parse(order.next_transition_at) : NaN;
    if (Number.isFinite(ts) && ts < earliest) earliest = ts;
  }

  if (!Number.isFinite(earliest)) return 2500;
  return Math.min(Math.max(earliest - now + 250, 750), 2500);
}

export function hasAddress(profile) {
  return Boolean(
    profile?.address?.trim() && profile.address.trim().toLowerCase() !== "city centre"
  );
}

export function typedApproval(message, latest, activeId, voice) {
  return (
    !voice &&
    /^yes$/i.test(message.trim()) &&
    Boolean(activeId) &&
    latest?.id === activeId &&
    !latest.pending &&
    !latest.error &&
    ["approval", "challenge"].includes(latest.action?.kind)
  );
}

export function canApprove(profile, cart, preview, action, now = Date.now()) {
  return Boolean(
    hasAddress(profile) &&
    cart?.can_preview &&
    preview &&
    preview.cart.draft_id === cart.draft_id &&
    preview.cart.cart_version === cart.cart_version &&
    Date.parse(preview.expires_at) > now &&
    action &&
    (!action.challenge || Date.parse(action.challenge.expires_at) > now)
  );
}

// Keep the original search context on each reply, including older ones.
export function updateReply(reply, type, data) {
  switch (type) {
    case "progress":
      return { ...reply, step: data.step };
    case "tool_summary":
      return { ...reply, tools: [...reply.tools, data] };
    case "message":
      return {
        ...reply,
        text: data.text,
        language: data.language ?? reply.language,
        selected: data.selected_evidence_ids,
        fallback: data.fallback,
      };
    case "error":
      return {
        ...reply,
        error: data.safe_message || "Genie couldn’t finish that request.",
        language: data.language ?? reply.language,
        action: null,
      };
    case "decision_request":
      return { ...reply, action: data, preview: data.preview ?? reply.preview };
    case "snapshot": {
      if (data.kind === "menu") return { ...reply, restaurants: [data.result] };
      if (data.kind === "search")
        return { ...reply, restaurants: data.result.restaurants, context: data.result.context_id };
      if (["order", "preview", "cart"].includes(data.kind))
        return { ...reply, [data.kind]: data[data.kind] };
      return reply;
    }
    default:
      return reply;
  }
}

// An interrupted POST may have already committed. Recover only by reading its saved events.
export async function runTurn({ body, token, onEvent }) {
  let sequence = 0,
    conversation,
    complete = false;
  function consume(event) {
    if (event.sequence <= sequence || complete) return;
    sequence = event.sequence;
    const type = event.event_type ?? event.eventType;
    if (type === "turn_receipt") conversation = event.payload.conversation_id;
    if (type === "done") complete = true;
    onEvent(type, event.payload);
  }
  try {
    await streamChat({ body, token, onEvent: consume });
  } catch (error) {
    if (!conversation) throw error;
  }
  if (complete) return;
  if (conversation) {
    const path =
      "/conversations/" +
      encodeURIComponent(conversation) +
      "/turns/" +
      body.turn_id +
      "?after_sequence=" +
      sequence;
    const saved = await apiFetch(path, { token });
    saved.events.forEach(consume);
  }
  if (!complete) throw Error("Reply interrupted. Check your cart and orders before retrying.");
}
