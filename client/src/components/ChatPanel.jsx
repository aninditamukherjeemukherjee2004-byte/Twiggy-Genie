import { useState } from "react";
import { apiFetch } from "../api.js";
import { useApp } from "../state.jsx";

export function ChatPanel() {
  const {
    messages,
    pendingAction,
    setPendingAction,
    turnVersion,
    streaming,
    sendTurn,
    token,
    refreshWorkspace,
  } = useApp();
  const [input, setInput] = useState("");

  async function handleSend(e) {
    e.preventDefault();
    const text = input.trim();
    if (!text || streaming) {
      return;
    }
    setInput("");
    await sendTurn({ message: text });
  }

  async function handleDecision(choice) {
    if (!pendingAction || streaming) {
      return;
    }
    const action = pendingAction;
    setPendingAction(null);
    await sendTurn({
      decision: {
        event_id: crypto.randomUUID(),
        pending_action_id: action.pending_action_id,
        expected_turn_version: turnVersion,
        choice,
      },
    });
  }

  async function quickAdd(dishId) {
    await apiFetch("/cart/items", {
      method: "POST",
      token,
      body: { dish_id: dishId, quantity: 1 },
    });
    await refreshWorkspace(token);
  }

  return (
    <div className="flex h-[640px] flex-col rounded-xl border border-stone-200 bg-white">
      <div className="border-b border-stone-200 px-4 py-3">
        <h2 className="text-sm font-semibold text-stone-900">Twiggy Genie Assistant</h2>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`rounded-xl p-3 text-sm ${
              msg.role === "user"
                ? "ml-auto max-w-[80%] bg-amber-600 text-white"
                : msg.isError
                  ? "max-w-[90%] bg-red-50 text-red-700"
                  : "max-w-[90%] bg-stone-100 text-stone-800"
            }`}
          >
            {msg.tools?.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-1">
                {msg.tools.map((t, idx) => (
                  <span
                    key={idx}
                    className={`rounded px-1.5 py-0.5 text-[11px] font-mono ${
                      t.ok ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"
                    }`}
                  >
                    {t.tool}
                  </span>
                ))}
              </div>
            )}
            <p>{msg.text}</p>

            {msg.cards?.length > 0 && (
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {msg.cards.map((dish) => (
                  <div
                    key={dish.evidence_id}
                    className="flex items-center justify-between rounded-lg border border-stone-200 bg-white p-2 text-xs"
                  >
                    <div>
                      <div className="font-medium text-stone-900">{dish.display_name}</div>
                      <div className="text-stone-500">
                        {dish.restaurant_name} · ₹{dish.price}
                        {dish.eta_minutes ? ` · ${dish.eta_minutes}m` : ""}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => quickAdd(dish.dish_id)}
                      className="rounded bg-amber-600 px-2 py-1 font-medium text-white hover:bg-amber-700"
                    >
                      Add
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {pendingAction && (
        <div className="border-t border-amber-200 bg-amber-50 p-3">
          <p className="text-xs font-medium text-amber-900">
            {pendingAction.kind === "challenge"
              ? `High-value second confirmation required (₹${pendingAction.challenge.amount})`
              : `Approve order preview (₹${pendingAction.preview.cart.total})?`}
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={() => handleDecision("accept")}
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              {pendingAction.kind === "challenge" ? "Confirm High-Value Order" : "Approve & Place"}
            </button>
            <button
              type="button"
              onClick={() => handleDecision("decline")}
              className="rounded-lg bg-stone-200 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-300"
            >
              Decline
            </button>
          </div>
        </div>
      )}

      <form onSubmit={handleSend} className="flex gap-2 border-t border-stone-200 p-3">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask Genie (e.g. dosa, add D0001, preview)..."
          className="flex-1 rounded-lg border border-stone-300 px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={streaming}
          className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
        >
          {streaming ? "..." : "Send"}
        </button>
      </form>
    </div>
  );
}
