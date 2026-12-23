import { apiFetch } from "../api.js";
import { useApp } from "../state.jsx";

export function OrderPanel() {
  const { orders, token, refreshWorkspace } = useApp();

  async function cancel(order) {
    await apiFetch(`/orders/${encodeURIComponent(order.order_id)}/cancel`, {
      method: "POST",
      token,
      body: { expected_status_version: order.status_version },
    });
    await refreshWorkspace(token);
  }

  return (
    <div className="rounded-xl border border-stone-200 bg-white p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-stone-900">Orders</h2>
        <button
          type="button"
          onClick={() => refreshWorkspace(token)}
          className="text-xs text-amber-700 hover:underline"
        >
          Refresh
        </button>
      </div>

      {orders.length === 0 ? (
        <p className="mt-2 text-xs text-stone-500">No orders placed yet.</p>
      ) : (
        <div className="mt-3 space-y-2">
          {orders.map((order) => (
            <div key={order.order_id} className="rounded-lg border border-stone-200 p-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] text-stone-500">
                  {order.order_id.slice(0, 8)}
                </span>
                <span className="rounded bg-stone-100 px-1.5 py-0.5 font-medium text-stone-800">
                  {order.status}
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between">
                <span>
                  ₹{order.total} · ETA {order.eta_minutes}m
                </span>
                {order.cancellable && (
                  <button
                    type="button"
                    onClick={() => cancel(order)}
                    className="text-red-600 hover:underline"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
