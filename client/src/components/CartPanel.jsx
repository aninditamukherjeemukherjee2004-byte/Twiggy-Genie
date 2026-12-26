import { useState } from "react";
import { useApp } from "../state.jsx";
import { Icon, money } from "./UI.jsx";
import { OrderPanel } from "./OrderPanel.jsx";

export function Quantity({ item }) {
  const { editCart, busy } = useApp();
  const update = (quantity) =>
    editCart(
      "/items/" + encodeURIComponent(item.dish_id),
      quantity ? "PATCH" : "DELETE",
      quantity ? { quantity } : {}
    );
  return (
    <div className="quantity">
      <button
        disabled={busy}
        aria-label={"Decrease " + item.name}
        onClick={() => update(item.quantity - 1)}
      >
        <Icon name="minus" size={15} />
      </button>
      <span>{item.quantity}</span>
      <button
        disabled={busy}
        aria-label={"Increase " + item.name}
        onClick={() => update(item.quantity + 1)}
      >
        <Icon name="plus" size={15} />
      </button>
    </div>
  );
}

function Basket() {
  const { cart, editCart, busy, setPanel, profile } = useApp();
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <div className="row">
        <h2>Your cart</h2>
        {!!cart.items.length &&
          (confirm ? (
            <button
              className="danger"
              disabled={busy}
              onClick={() => {
                editCart("", "DELETE");
                setConfirm(false);
              }}
            >
              Confirm clear
            </button>
          ) : (
            <button className="quiet" onClick={() => setConfirm(true)}>
              Clear
            </button>
          ))}
      </div>
      {cart.items.length ? (
        <div className="line-items">
          {cart.items.map((item) => (
            <div key={item.dish_id} className="line-item">
              <div className="row">
                <strong>{item.name}</strong>
                <b>{money(item.line_total)}</b>
              </div>
              <div className="row">
                <small>
                  {item.dish_id} · {money(item.unit_price)} each
                </small>
                <Quantity item={item} />
              </div>
            </div>
          ))}
          {confirm && <button onClick={() => setConfirm(false)}>Keep items</button>}
        </div>
      ) : (
        <div className="empty">
          <svg
            viewBox="0 0 168 148"
            width="166"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinejoin="round"
            strokeLinecap="round"
          >
            <path
              fill="#c2dc9f"
              stroke="none"
              d="M24 99C-2 54 41 7 88 16c57 9 87 82 31 109-41 20-77 3-95-26Z"
            />
            <g transform="rotate(-9 83 72)">
              <path fill="#fff8e8" d="m51 51 58-1 13 67-70 2Z" />
              <path d="m109 50 13 3 11 59-11 5-6-12-3-29" fill="#edab76" />
              <path d="M67 60V43c0-24 30-24 30-1v17M74 78h.2M96 78h.2M77 89q8 9 15-1" />
            </g>
            <path
              fill="#f6a144"
              d="M136 17q1 16 14 17-13 2-14 16-2-14-14-16 13-1 14-17ZM24 73q2 12 11 13-9 1-11 11-2-10-11-11 9-1 11-13Z"
            />
          </svg>
          <h3>Nothing in here yet</h3>
          <p>Add a dish from Genie’s recommendations to get started.</p>
        </div>
      )}
      <div className="cart-base">
        {cart.blocking_reasons?.map((reason) => (
          <p className="notice" key={reason}>
            {reason.replaceAll("_", " ")}
          </p>
        ))}
        <div className="row">
          <span>Budget</span>
          <span>{money(profile.budget)}</span>
        </div>
        <div className="row total">
          <span>Total</span>
          <strong aria-live="polite">{money(cart.total)}</strong>
        </div>
        <button
          className="primary"
          disabled={busy || !cart.can_preview}
          onClick={() => setPanel("address")}
        >
          Checkout
          <Icon name="arrow" />
        </button>
      </div>
    </>
  );
}

export function CartPanel() {
  const { tab, setTab, cart, orders } = useApp();
  if (!cart) return null;
  return (
    <div className="cart-panel">
      <div className="cart-tabs">
        <button aria-pressed={tab === "cart"} onClick={() => setTab("cart")}>
          <Icon name="bag" size={17} />
          Cart {cart.items.reduce((sum, x) => sum + x.quantity, 0) || ""}
        </button>
        <button aria-pressed={tab === "orders"} onClick={() => setTab("orders")}>
          <Icon name="orders" size={17} />
          Orders {orders.length || ""}
        </button>
      </div>
      {tab === "cart" ? <Basket /> : <OrderPanel />}
    </div>
  );
}
