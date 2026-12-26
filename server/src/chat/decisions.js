import { randomUUID } from "node:crypto";
import { localize } from "./language.js";

/**
 * Process an explicit user decision (accept or decline) against a pending approval or challenge.
 */
export async function handleDecision({ conversation, decision, mcpClient, emit, language }) {
  const pending = conversation.pendingAction;
  if (
    !pending ||
    !["approval", "challenge"].includes(pending.type) ||
    pending.pendingActionId !== decision.pending_action_id ||
    decision.expected_turn_version !== conversation.turnVersion - 1
  ) {
    emit("error", {
      code: "INVALID_PENDING_ACTION",
      safe_message: localize(
        language,
        "Pending action is missing or superseded.",
        "इस order preview की confirmation अब valid नहीं है। नया preview खोलें।"
      ),
      retryable: false,
      recovery_action: "Request a fresh order preview before confirming.",
    });
    return;
  }

  if (decision.choice === "decline") {
    conversation.pendingAction = null;
    emit("message", {
      text: localize(
        language,
        "No worries at all! I didn't place the order — your cart is cozy and waiting whenever you want to tweak it.",
        "कोई बात नहीं जी! मैंने order place नहीं किया — आपका cart बिल्कुल safe है, जब चाहें बदल सकते हैं।"
      ),
      grounded: true,
    });
    return;
  }

  const placeArgs =
    pending.type === "challenge"
      ? {
          confirmation_id: pending.confirmationId,
          operation_id: decision.event_id,
          challenge_response: {
            challenge_id: pending.challengeId,
            event_id: decision.event_id,
            choice: "accept",
          },
        }
      : {
          confirmation_id: pending.confirmationId,
          operation_id: decision.event_id,
        };

  emit("progress", { step: "placing_order" });
  const result = await mcpClient.callTool({ name: "place_order", arguments: placeArgs });
  emit("tool_summary", {
    tool: "place_order",
    ok: !result.isError,
    status: result.isError ? result.structuredContent?.code : "ok",
  });

  if (result.isError) {
    conversation.pendingAction = null;
    emit("error", result.structuredContent);
    return;
  }

  const body = result.structuredContent;
  if (body?.code === "HIGH_VALUE_CONFIRMATION_REQUIRED") {
    const nextActionId = randomUUID();
    conversation.pendingAction = {
      pendingActionId: nextActionId,
      type: "challenge",
      confirmationId: pending.confirmationId,
      challengeId: body.challenge_id,
      amount: body.amount,
      expiresAt: new Date(body.expires_at),
    };
    emit("decision_request", {
      pending_action_id: nextActionId,
      kind: "challenge",
      challenge: body,
      expected_turn_version: conversation.turnVersion,
    });
    emit("message", {
      text: localize(
        language,
        `Ooh, quick heads-up! Your order totals ₹${body.amount}, which goes over ₹2,000. Are you sure you'd like to go ahead and place it? Just confirm once more and I'll send it right over!`,
        `अरे वाह, एक छोटा-सा heads-up! आपके order का total ₹${body.amount} है, जो ₹2,000 से ज़्यादा है। क्या आप पक्का इसे place करना चाहते हैं? एक बार फिर confirm कर दीजिए!`
      ),
      grounded: true,
    });
    return;
  }

  conversation.pendingAction = null;
  emit("snapshot", { kind: "order", order: body }, body.status_version);
  emit("message", {
    text: localize(
      language,
      `Woohoo, your order is officially placed! Total is ₹${body.total} and it should arrive in ~${body.eta_minutes} min — you can follow every step live right below!`,
      `Yay, आपका order place हो गया है! Total ₹${body.total} है और delivery लगभग ${body.eta_minutes} मिनट में हो जाएगी — आप नीचे live track कर सकते हैं!`
    ),
    grounded: true,
  });
}
