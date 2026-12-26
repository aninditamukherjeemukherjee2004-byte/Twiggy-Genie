import { useEffect, useState } from "react";
import { ORDER_STEPS } from "../features/chat/turn.js";
import { useApp } from "../state.jsx";
import { Icon, money } from "./UI.jsx";

export function Summary({ value }) {
  return (
    <div className="summary">
      {value.items.map((item) => (
        <div key={item.dish_id}>
          <span>
            {item.quantity} × {item.name} <small className="dish-id">({item.dish_id})</small>
          </span>
          <span>{money(item.line_total)}</span>
        </div>
      ))}
      {value.charge_lines?.map((line, i) => (
        <div key={i}>
          <span>{line.name ?? line.label}</span>
          <span>{money(line.amount)}</span>
        </div>
      ))}
      <div className="total">
        <span>Total</span>
        <strong>{money(value.total)}</strong>
      </div>
    </div>
  );
}

const STATUS_LABELS = Object.fromEntries([...ORDER_STEPS, ["CANCELLED", "Cancelled"]]);
const STAGE_DETAILS = [
  ["orders", "Waiting for the restaurant to accept."],
  ["check", "The restaurant accepted your order."],
  ["cooking", "The kitchen is preparing your dishes."],
  ["scooter", "Your order is on its way."],
  ["bag", "Your order has arrived."],
];

export function DeliveryTime({ value }) {
  const {
    eta_minutes: total,
    prep_minutes: prep,
    travel_minutes: travel,
    delivery_at: delivery,
  } = value;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!delivery) return;
    const timer = setInterval(() => setNow(Date.now()), 10000);
    return () => clearInterval(timer);
  }, [delivery]);
  const left = delivery ? Math.min(total, Math.ceil((Date.parse(delivery) - now) / 60000)) : null;
  return (
    <div className="delivery-time">
      <div className="row">
        <strong>{left === null ? "Delivery estimate" : "Time remaining"}</strong>
        <b>{left === null ? total + " min" : left > 0 ? left + " min" : "Due now"}</b>
      </div>
      {prep != null && travel != null && (
        <>
          {delivery && <small>Original estimate · {total} min</small>}
          <div className="duration-track" aria-hidden="true">
            <span style={{ width: (total ? (100 * prep) / total : 0) + "%" }} />
          </div>
          <div className="duration-labels">
            <span>
              <Icon name="cooking" size={16} /> {prep} min prep
            </span>
            <span>
              <Icon name="scooter" size={16} /> {travel} min travel
            </span>
          </div>
        </>
      )}
    </div>
  );
}

export function Receipt({ order }) {
  const { busy, cancelOrder } = useApp();
  const [confirm, setConfirm] = useState(false);
  const statusLabel =
    STATUS_LABELS[order.status] ?? order.status.toLowerCase().replaceAll("_", " ");
  const currentStep = ORDER_STEPS.findIndex(([code]) => code === order.status);
  return (
    <article className="receipt order-receipt">
      <div className="row order-heading" role="status">
        <strong>{statusLabel}</strong>
        {order.placed_at && (
          <time>
            {new Date(order.placed_at).toLocaleDateString("en-IN", {
              month: "short",
              day: "numeric",
            })}
          </time>
        )}
      </div>
      <small>Order #{order.order_id}</small>
      {order.eta_minutes != null && !["CANCELLED", "DELIVERED"].includes(order.status) && (
        <DeliveryTime value={order} />
      )}
      <div className="order-scene" data-stage={order.status} key={order.status} aria-hidden="true">
        <span className="order-scene-trail" />
        <span className="order-scene-icon">
          <Icon name={STAGE_DETAILS[currentStep]?.[0] ?? "close"} size={41} />
        </span>
        <span className="order-scene-accent">✦</span>
      </div>
      {currentStep >= 0 && (
        <ol className="order-steps" aria-label="Order progress">
          {ORDER_STEPS.map(([code, label], index) => {
            const state =
              index < currentStep ? "done" : index === currentStep ? "current" : "upcoming";
            return (
              <li
                key={code}
                data-state={state}
                aria-current={state === "current" ? "step" : undefined}
              >
                <span className="stage-icon">
                  <Icon name={state === "done" ? "check" : STAGE_DETAILS[index][0]} size={17} />
                </span>
                <div>
                  <strong>{label}</strong>
                  {state === "current" && <p key={code}>{STAGE_DETAILS[index][1]}</p>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <Summary value={order} />
      {order.status === "DELIVERED" && (
        <p className="delivered-note">Order delivered — enjoy your meal!</p>
      )}

      {order.cancellable &&
        (confirm ? (
          <div className="row">
            <button disabled={busy} onClick={() => setConfirm(false)}>
              Keep order
            </button>
            <button className="danger" disabled={busy} onClick={() => cancelOrder(order)}>
              Confirm cancellation
            </button>
          </div>
        ) : (
          <button className="danger" onClick={() => setConfirm(true)}>
            Cancel order
          </button>
        ))}
    </article>
  );
}
export function OrderPanel() {
  const { orders, reload, busy } = useApp();
  return (
    <>
      <div className="row">
        <h2>Your orders</h2>
        <button disabled={busy} onClick={reload} className="inline-action">
          <Icon name="refresh" size={16} />
          Refresh
        </button>
      </div>
      {!orders.length && (
        <div className="empty">
          <Icon name="orders" size={52} />
          <h3>No orders yet</h3>
          <p>After checkout, track your orders here.</p>
        </div>
      )}
      {orders.map((order) => (
        <Receipt key={order.order_id} order={order} />
      ))}
    </>
  );
}
