import { useRef } from "react";
import { useApp } from "../state.jsx";
import { Icon, money, diets } from "./UI.jsx";
import { Quantity } from "./CartPanel.jsx";

import { dishPhoto } from "../landing/Plate.jsx";
function DishPicture({ dish }) {
  const image = dishPhoto(dish);
  return (
    <div className="dish-picture">
      {image ? (
        <img src={image} alt="" />
      ) : (
        <svg
          width="60"
          viewBox="0 0 80 80"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="40" cy="40" r="34" fill="#fff9ea" />
          <circle cx="40" cy="40" r="30" strokeWidth="1" />
          <path d="M25 24v8a6 6 0 0 0 12 0v-8m-6 0v32M51 56V24q-8 5-7 18l7 1" />
        </svg>
      )}
    </div>
  );
}
function Dish({ dish, context, selected }) {
  const { cart, busy, editCart } = useApp();
  const item = cart.items.find((x) => x.dish_id === dish.dish_id);
  const unknown = dish.coverage_status === "unknown" || !dish.listed_allergens;
  const add = () =>
    editCart("/items", "POST", {
      dish_id: dish.dish_id,
      restaurant_id: dish.restaurant_id,
      quantity: 1,
      context_id: context,
    });
  return (
    <article className="result-dish">
      <DishPicture dish={dish} />
      <div className="dish-content">
        <h4>
          {dish.display_name} {selected && <span className="match">Genie pick</span>}
        </h4>
        <div className="dish-meta">
          <b>{money(dish.price)}</b>
          <span className="dish-id" title="Dish ID">
            {dish.dish_id}
          </span>
          <span>
            {dish.diet_class === "egg" ? "Egg" : (diets[dish.diet_class] ?? dish.diet_class)}
          </span>
          {dish.jain_status && <span>Jain-friendly</span>}
          {dish.rating != null && <span>★ {dish.rating}</span>}
        </div>
        {dish.eta_minutes != null && (
          <div className="dish-time">
            <Icon name="scooter" size={17} />
            <strong>{dish.eta_minutes} min</strong>
            {dish.prep_minutes != null && dish.travel_minutes != null && (
              <span>
                {dish.prep_minutes} prep + {dish.travel_minutes} travel
              </span>
            )}
          </div>
        )}
        <details>
          <summary>Allergens &amp; details</summary>
          <p>
            {unknown
              ? "Allergen information unavailable"
              : dish.listed_allergens.length
                ? "Listed allergens · " + dish.listed_allergens.join(", ")
                : "No allergens listed"}
            . Check with the restaurant about ingredients and cross-contact.
          </p>
          {dish.spice != null && <p>Spice level · {dish.spice}/5</p>}
        </details>
      </div>
      {item ? (
        <Quantity item={item} />
      ) : (
        <button
          disabled={busy || dish.eligible === false}
          className="add"
          aria-label={
            dish.eligible === false
              ? dish.display_name + " unavailable"
              : "Add " + dish.display_name
          }
          onClick={add}
        >
          {dish.eligible === false ? (
            "—"
          ) : (
            <>
              Add <Icon name="plus" size={14} />
            </>
          )}
        </button>
      )}
    </article>
  );
}

function Restaurant({ restaurant, reply }) {
  const track = useRef(null);
  const { cart } = useApp();
  const { name, dishes, restaurant_id: id } = restaurant;
  const other = cart.items.length > 0 && cart.restaurant_id !== id;
  function scrollDishes(direction) {
    const rail = track.current;
    const cards = [...rail.children];
    const firstOffset = cards[0].offsetLeft;
    const positions = cards.map((card) => card.offsetLeft - firstOffset);
    const current = positions.reduce(
      (nearest, left, index) =>
        Math.abs(left - rail.scrollLeft) < Math.abs(positions[nearest] - rail.scrollLeft)
          ? index
          : nearest,
      0
    );
    const target = Math.max(0, Math.min(current + direction, positions.length - 1));
    rail.scrollTo({
      left: positions[target],
      behavior: "instant",
    });
  }
  return (
    <section className="restaurant">
      <div className="row">
        <h3>
          <Icon name="shop" size={19} />
          {name}
        </h3>
        {dishes.length > 1 && (
          <div className="dish-nav">
            <button
              type="button"
              aria-label={`Previous dishes from ${name}`}
              onClick={() => scrollDishes(-1)}
            >
              ←
            </button>
            <button
              type="button"
              aria-label={`Next dishes from ${name}`}
              onClick={() => scrollDishes(1)}
            >
              →
            </button>
          </div>
        )}
      </div>
      {other && (
        <p className="restriction">
          Your cart has items from another restaurant. Order or clear those items before switching.
        </p>
      )}
      <div
        className="dish-rail"
        role="region"
        aria-label={`Dishes from ${name}`}
        tabIndex={0}
        ref={track}
      >
        {dishes.map((d) => (
          <Dish
            key={d.dish_id}
            dish={other ? { ...d, eligible: false } : d}
            context={reply.context}
            selected={reply.selected?.includes(d.evidence_id)}
          />
        ))}
      </div>
    </section>
  );
}

export function Results({ reply }) {
  const groups = reply.restaurants.filter((r) => r.dishes.length);
  if (!groups.length)
    return <p>No matching dishes. Try a different dish or check your preferences.</p>;
  return (
    <div className="results">
      {groups.map((restaurant) => (
        <Restaurant key={restaurant.restaurant_id} restaurant={restaurant} reply={reply} />
      ))}
    </div>
  );
}
