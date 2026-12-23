import { apiFetch } from "../api.js";
import { useApp } from "../state.jsx";

export function CartPanel() {
  const { cart, token, refreshWorkspace, sendTurn } = useApp();

  if (!cart) {
    return null;
  }

  async function updateQty(dishId, quantity) {
    if (quantity < 1) {
      await apiFetch(`/cart/items/${encodeURIComponent(dishId)}`, {
        method: "DELETE",
        token,
        body: { expected_cart_version: cart.cart_version },
      });
    } else {
      await apiFetch(`/cart/items/${encodeURIComponent(dishId)}`, {
        method: "PATCH",
        token,
        body: { quantity, expected_cart_version: cart.cart_version },
      });
    }
    await refreshWorkspace(token);
  }

  async function clear() {
    await apiFetch("/cart", {
      method: "DELETE",
      token,
      body: { expected_cart_version: cart.cart_version },
    });
    await refreshWorkspace(token);
  }

  return (
    <div className="rounded-xl border border-stone-200 bg-white p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-stone-900">Cart (v{cart.cart_version})</h2>
        {cart.items.length > 0 && (
          <button type="button" onClick={clear} className="text-xs text-stone-500 hover:text-red-600">
            Clear
          </button>
        )}
      </div>

      {cart.items.length === 0 ? (
        <p className="mt-2 text-xs text-stone-500">Your cart is empty.</p>
      ) : (
        <div className="mt-3 space-y-2">
          {cart.items.map((item) => (
            <div key={item.dish_id} className="flex items-center justify-between text-xs">
              <div>
                <div className="font-medium text-stone-800">{item.name}</div>
                <div className="text-stone-500">₹{item.unit_price} each</div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => updateQty(item.dish_id, item.quantity - 1)}
                  className="h-6 w-6 rounded border border-stone-300"
                >
                  -
                </button>
                <span className="w-4 text-center">{item.quantity}</span>
                <button
                  type="button"
                  onClick={() => updateQty(item.dish_id, item.quantity + 1)}
                  className="h-6 w-6 rounded border border-stone-300"
                >
                  +
                </button>
              </div>
            </div>
          ))}

          <div className="border-t border-stone-200 pt-2 text-xs">
            <div className="flex justify-between font-semibold">
              <span>Total</span>
              <span>₹{cart.total}</span>
            </div>
          </div>

          {cart.blocking_reasons?.length > 0 && (
            <p className="text-xs text-red-600">{cart.blocking_reasons.join("; ")}</p>
          )}

          <button
            type="button"
            disabled={!cart.can_preview}
            onClick={() => sendTurn({ message: "preview" })}
            className="w-full rounded-lg bg-amber-600 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
          >
            Preview Order
          </button>
        </div>
      )}
    </div>
  );
}
