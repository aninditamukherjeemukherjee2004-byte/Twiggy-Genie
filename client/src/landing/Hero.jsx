import { useEffect, useRef, useState } from "react";
import { meals, Plate } from "./Plate.jsx";

const brand = "Twiggy.";
const mealAt = (position) => meals[((position % meals.length) + meals.length) % meals.length];

function Chevron({ back }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
    >
      <path d={back ? "M15 5L8 12l7 7" : "M9 5l7 7-7 7"} />
    </svg>
  );
}

export function Hero() {
  const [current, setCurrent] = useState(2);
  const [hasMoved, setHasMoved] = useState(false);
  const [touching, setTouching] = useState(false);
  const touch = useRef(null);
  const meal = mealAt(current);
  const advance = (step) => {
    setHasMoved(true);
    setCurrent((position) => position + step);
  };

  // Restart the full delay after a manual move or a touch gesture.
  useEffect(() => {
    if (touching) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let timer;
    function schedule() {
      clearTimeout(timer);
      if (!reduced.matches && !document.hidden) {
        timer = setTimeout(() => advance(1), 3000);
      }
    }
    schedule();
    reduced.addEventListener("change", schedule);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      clearTimeout(timer);
      reduced.removeEventListener("change", schedule);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [current, touching]);

  function handleSwipe(event) {
    setTouching(false);
    if (!touch.current) return;
    const end = event.changedTouches[0];
    const dx = end.clientX - touch.current.clientX;
    const dy = end.clientY - touch.current.clientY;
    touch.current = null;
    if (Math.abs(dx) > Math.max(40, Math.abs(dy))) advance(dx < 0 ? 1 : -1);
  }

  return (
    <section
      id="home"
      className={"hero" + (hasMoved ? " has-moved" : "")}
      style={{
        "--meal-color": meal.color,
        "--ink": meal.id === "dosa" ? "var(--cream)" : "var(--pine)",
      }}
      aria-label="Featured dishes"
      aria-roledescription="carousel"
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") advance(-1);
        if (event.key === "ArrowRight") advance(1);
      }}
      onTouchStart={(event) => {
        setTouching(true);
        touch.current = event.touches[0];
      }}
      onTouchCancel={() => {
        touch.current = null;
        setTouching(false);
      }}
      onTouchEnd={handleSwipe}
    >
      <header>
        <a className="brand" href="#home">
          Twiggy <em>Genie</em>
        </a>
        <nav aria-label="Main">
          <a href="#menu">Explore</a>
          <a href="#how">How it works</a>
          <a href="/chat">Ask Genie</a>
          <a href="/login">Log in</a>
        </nav>
        <div className="hero-links">
          <a className="join" href="/signup">
            Sign up
          </a>
          <a className="cart-link" href="/chat#cart" aria-label="Open your cart">
            <svg
              viewBox="0 0 24 24"
              width="24"
              height="24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.65"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M2 3h3l3 13h11l2-9H6" />
              <circle cx="9.5" cy="20" r="1.3" />
              <circle cx="18" cy="20" r="1.3" />
            </svg>
          </a>
        </div>
      </header>
      <i className="leaf" />
      <i className="leaf" />
      <i className="leaf" />
      <h1 aria-label={brand}>
        <svg viewBox="0 0 1000 250" preserveAspectRatio="none" aria-hidden="true">
          <text
            x="495"
            y="229"
            textAnchor="middle"
            textLength="950"
            lengthAdjust="spacingAndGlyphs"
            fill="currentColor"
          >
            {brand}
          </text>
        </svg>
      </h1>
      <div className="plate-track" aria-hidden="true">
        {[-2, -1, 0, 1, 2].map((slot) => (
          <div className="hero-dish" key={current + slot} style={{ "--slot": slot }}>
            <Plate meal={mealAt(current + slot)} />
          </div>
        ))}
      </div>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {meal.name}
      </span>
      <button className="previous" aria-label="Previous dish" onClick={() => advance(-1)}>
        <Chevron back />
      </button>
      <button className="next" aria-label="Next dish" onClick={() => advance(1)}>
        <Chevron />
      </button>
    </section>
  );
}
