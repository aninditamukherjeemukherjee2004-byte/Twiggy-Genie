import { Client } from "@modelcontextprotocol/sdk/client";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { randomUUID } from "node:crypto";
import { createMcpServer } from "../mcp/tools.js";
import { deterministicEvidenceSummary, validateGeneratedSummary } from "../services/search/evidence.js";

async function createGenieMcpClient({ user, requestId, settings }) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const mcpServer = createMcpServer({ user, channel: "genie", requestId, settings });
  const mcpClient = new Client({ name: "genie-controller", version: "1.0.0" });
  await mcpServer.connect(serverTransport);
  await mcpClient.connect(clientTransport);
  return {
    mcpClient,
    async close() {
      await clientTransport.close();
      await mcpServer.close();
    },
  };
}

function fallbackInterpret(userText) {
  const text = userText.trim();
  const lower = text.toLowerCase();

  if (/^view\s*cart$/i.test(text)) {
    return { action: "view_cart", evidence_spans: [], unresolved_terms: [] };
  }
  if (/^preview(\s+order)?$/i.test(text)) {
    return { action: "preview", evidence_spans: [], unresolved_terms: [] };
  }
  if (/^clear(\s+cart)?$/i.test(text)) {
    return { action: "clear", evidence_spans: [], unresolved_terms: [] };
  }
  const addMatch = /^add\s+([A-Za-z0-9_-]+)(?:\s+x?(\d+))?$/i.exec(text);
  if (addMatch) {
    return {
      action: "add",
      target_reference: addMatch[1],
      quantity: addMatch[2] ? Number(addMatch[2]) : 1,
      evidence_spans: [{ field: "target_reference", text: addMatch[1] }],
      unresolved_terms: [],
    };
  }
  const trackMatch = /^track\s+([A-Za-z0-9_-]+)$/i.exec(text);
  if (trackMatch) {
    return {
      action: "track",
      target_reference: trackMatch[1],
      evidence_spans: [{ field: "target_reference", text: trackMatch[1] }],
      unresolved_terms: [],
    };
  }
  const cancelMatch = /^cancel\s+([A-Za-z0-9_-]+)$/i.exec(text);
  if (cancelMatch) {
    return {
      action: "cancel",
      target_reference: cancelMatch[1],
      evidence_spans: [{ field: "target_reference", text: cancelMatch[1] }],
      unresolved_terms: [],
    };
  }
  const menuMatch = /^menu\s+([A-Za-z0-9_-]+)$/i.exec(text);
  if (menuMatch) {
    return {
      action: "menu",
      target_reference: menuMatch[1],
      evidence_spans: [{ field: "target_reference", text: menuMatch[1] }],
      unresolved_terms: [],
    };
  }
  if (/^(yes|ok|confirm|place)$/i.test(lower)) {
    return {
      action: "clarify",
      evidence_spans: [],
      unresolved_terms: [text],
    };
  }

  return {
    action: "search",
    positive_query: text,
    evidence_spans: [{ field: "positive_query", text }],
    unresolved_terms: [],
  };
}

async function interpretTurn(userText, context, settings) {
  if (!settings.AI_SERVICE_URL) {
    return fallbackInterpret(userText);
  }

  const res = await fetch(`${settings.AI_SERVICE_URL}/interpret`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ user_text: userText, context }),
    signal: AbortSignal.timeout(settings.operations.retry.read.deadline_ms),
  });
  if (!res.ok) {
    throw Object.assign(new Error("Could not interpret request clearly"), {
      status: 422,
      code: "INTERPRETATION_FAILED",
      recoveryAction: "Rephrase your request with clear dish or action details.",
    });
  }
  const data = await res.json();
  return data.intent;
}

async function generateSummary(query, evidence, settings) {
  if (!settings.AI_SERVICE_URL) {
    return deterministicEvidenceSummary(evidence);
  }
  try {
    const res = await fetch(`${settings.AI_SERVICE_URL}/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, evidence }),
      signal: AbortSignal.timeout(settings.operations.retry.read.deadline_ms),
    });
    if (!res.ok) {
      return deterministicEvidenceSummary(evidence);
    }
    return validateGeneratedSummary(await res.json(), evidence);
  } catch {
    return deterministicEvidenceSummary(evidence);
  }
}

/**
 * Execute an interpreted user message turn through MCP tools and emit SSE events.
 */
export async function handleMessageTurn({
  user,
  conversation,
  message,
  requestId,
  settings,
  emit,
}) {
  const { mcpClient, close } = await createGenieMcpClient({ user, requestId, settings });

  async function callMcp(name, args) {
    emit("progress", { step: name });
    const res = await mcpClient.callTool({ name, arguments: args });
    emit("tool_summary", {
      tool: name,
      ok: !res.isError,
      ...(res.isError ? { code: res.structuredContent?.code } : {}),
    });
    return res;
  }

  try {
    const intent = await interpretTurn(
      message,
      { selected_entity_ids: conversation.selectedEntityIds },
      settings
    );

    if (intent.action === "clarify" || intent.unresolved_terms?.length) {
      const pendingActionId = randomUUID();
      conversation.pendingAction = {
        pendingActionId,
        type: "clarification",
      };
      emit("message", {
        text: "Please clarify what dish, restaurant, or explicit action you would like to take. Use the approval buttons to confirm an order.",
        grounded: true,
      });
      return;
    }

    // Any new substantive turn suspends prior checkout approval.
    conversation.pendingAction = null;

    if (
      intent.dietary_additions?.length ||
      intent.allergen_mentions?.length ||
      intent.limits?.length
    ) {
      const cRes = await callMcp("set_order_constraints", {
        ...(intent.dietary_additions?.[0] ? { diet: intent.dietary_additions[0] } : {}),
        ...(intent.allergen_mentions?.length ? { allergens: intent.allergen_mentions } : {}),
        ...(intent.limits?.length ? { limits: intent.limits } : {}),
        operation_id: `${requestId}-constraints`,
      });
      if (cRes.isError) {
        emit("error", cRes.structuredContent);
        return;
      }
      emit("snapshot", { kind: "cart", cart: cRes.structuredContent }, cRes.structuredContent.cart_version);
    }

    if (intent.action === "search" || intent.action === "browse") {
      const sRes = await callMcp("search_restaurants", {
        ...(intent.positive_query ? { query: intent.positive_query } : {}),
        ...(intent.max_eta !== undefined ? { max_eta: intent.max_eta } : {}),
        purpose: intent.action === "browse" ? "browse" : "order",
      });
      if (sRes.isError) {
        emit("error", sRes.structuredContent);
        return;
      }
      const evidence = sRes.structuredContent.restaurants.flatMap((r) => r.dishes);
      conversation.selectedEntityIds = evidence.slice(0, 10).map((d) => d.dish_id);
      const summary = await generateSummary(message, evidence, settings);
      emit("snapshot", { kind: "search", result: sRes.structuredContent });
      emit("message", {
        text: summary.summary,
        selected_evidence_ids: summary.selected_evidence_ids,
        grounded: true,
        fallback: summary.fallback,
      });
      return;
    }

    if (intent.action === "menu" && intent.target_reference) {
      const mRes = await callMcp("get_menu", { restaurant_id: intent.target_reference });
      if (mRes.isError) {
        emit("error", mRes.structuredContent);
        return;
      }
      const summary = await generateSummary(message, mRes.structuredContent.dishes, settings);
      emit("snapshot", { kind: "menu", result: mRes.structuredContent });
      emit("message", { text: summary.summary, grounded: true, fallback: summary.fallback });
      return;
    }

    if (intent.action === "add" && intent.target_reference) {
      const aRes = await callMcp("add_to_cart", {
        dish_id: intent.target_reference,
        quantity: intent.quantity ?? 1,
        operation_id: `${requestId}-add`,
      });
      if (aRes.isError) {
        emit("error", aRes.structuredContent);
        return;
      }
      emit("snapshot", { kind: "cart", cart: aRes.structuredContent }, aRes.structuredContent.cart_version);
      emit("message", {
        text: `Updated cart: ${aRes.structuredContent.items.length} item(s), total INR ${aRes.structuredContent.total}.`,
        grounded: true,
      });
      return;
    }

    if (intent.action === "view_cart") {
      const vRes = await callMcp("view_cart", {});
      emit("snapshot", { kind: "cart", cart: vRes.structuredContent }, vRes.structuredContent.cart_version);
      emit("message", {
        text: `Cart total: INR ${vRes.structuredContent.total}.`,
        grounded: true,
      });
      return;
    }

    if (intent.action === "clear") {
      const clRes = await callMcp("clear_cart", { operation_id: `${requestId}-clear` });
      emit("snapshot", { kind: "cart", cart: clRes.structuredContent }, clRes.structuredContent.cart_version);
      emit("message", { text: "Cart cleared.", grounded: true });
      return;
    }

    if (intent.action === "preview") {
      const pRes = await callMcp("preview_order", { operation_id: `${requestId}-preview` });
      if (pRes.isError) {
        emit("error", pRes.structuredContent);
        return;
      }
      const preview = pRes.structuredContent;
      conversation.pendingAction = {
        pendingActionId: preview.pending_action_id,
        type: "approval",
        confirmationId: preview.confirmation_id,
        amount: preview.cart.total,
        expiresAt: new Date(preview.expires_at),
      };
      emit("snapshot", { kind: "preview", preview }, preview.cart.cart_version);
      emit("decision_request", {
        pending_action_id: preview.pending_action_id,
        kind: "approval",
        preview,
        expected_turn_version: conversation.turnVersion,
      });
      emit("message", {
        text: `Order preview ready: INR ${preview.cart.total}, ETA ${preview.eta_minutes} min. Please approve or decline.`,
        grounded: true,
      });
      return;
    }

    if (intent.action === "track" && intent.target_reference) {
      const tRes = await callMcp("track_order", { order_id: intent.target_reference });
      if (tRes.isError) {
        emit("error", tRes.structuredContent);
        return;
      }
      emit("snapshot", { kind: "order", order: tRes.structuredContent }, tRes.structuredContent.status_version);
      emit("message", {
        text: `Order ${tRes.structuredContent.order_id} is ${tRes.structuredContent.status}.`,
        grounded: true,
      });
      return;
    }

    if (intent.action === "cancel" && intent.target_reference) {
      const caRes = await callMcp("cancel_order", {
        order_id: intent.target_reference,
        operation_id: `${requestId}-cancel`,
      });
      if (caRes.isError) {
        emit("error", caRes.structuredContent);
        return;
      }
      emit("snapshot", { kind: "order", order: caRes.structuredContent }, caRes.structuredContent.status_version);
      emit("message", {
        text: `Order ${caRes.structuredContent.order_id} status: ${caRes.structuredContent.status}.`,
        grounded: true,
      });
      return;
    }

    emit("message", {
      text: "Please specify a dish, restaurant, or action (search, add, preview, track, cancel).",
      grounded: true,
    });
  } finally {
    await close();
  }
}

export { createGenieMcpClient };
