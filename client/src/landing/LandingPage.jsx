import { Hero } from "./Hero.jsx";
import { meals, Plate } from "./Plate.jsx";
import "./landing.css";

const steps = [
  ["Ask Genie", "Tell Genie what you feel like eating and how much you want to spend."],
  ["Pick a dish", "Compare dishes from nearby restaurants and add your favourites to your cart."],
  ["Order", "Enter your delivery address, review the total and confirm your order."],
];
const icons = {
  chatbot: "M32 7v6m-4-6h8M17 16h30a6 6 0 0 1 6 6v21a6 6 0 0 1-6 6H17a6 6 0 0 1-6-6V22a6 6 0 0 1 6-6ZM11 27H7v11h4m42-11h4v11h-4M23 29h.1M41 29h.1M23 38q9 8 18 0M20 49v5m24-5v5",
  dish: "M32 8a24 24 0 1 0 0 48 24 24 0 1 0 0-48Zm0 7a17 17 0 1 0 0 34 17 17 0 1 0 0-34ZM5 19v13m-3-13v9q0 4 6 4v24M59 19v37m0-37q-7 5-7 16h7",
  cart: "M5 10h6l5 29h31l7-21H13M18 46h28M22 54a3 3 0 1 0 0 .1M44 54a3 3 0 1 0 0 .1",
  pick: "M7 20h50l-7 34H14ZM18 20Q32-5 46 20M24 20l3 34m13-34-3 34",
  prep: "M12 56 26 37l-3-2L48 5q10 15-14 37l-5-3-14 19Z",
  serve: "M4 50h56M8 45a24 24 0 0 1 48 0ZM32 21v-7m-4 0h8",
  pot: "M7 23h50M12 28h40v21q0 6-6 6H18q-6 0-6-6ZM12 22q20-23 40 0M28 10q4-9 8 0M12 33H5q0 7 7 7m40-7h7q0 7-7 7",
  herb: "M17 59 40 21M23 50q-13-5-9-19 12 6 9 19m6-10q15 3 21-10-13-2-21 10m7-12q-11-5-9-19 11 8 9 19m3-5Q39 8 53 5q-1 14-14 18",
  clock: "M32 6a26 26 0 1 1 0 52 26 26 0 1 1 0-52Zm0 12v15l10 6",
};

function Icon({ name }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={icons[name]} />
    </svg>
  );
}

function PromiseSection() {
  return (
    <>
      <div className="highlights">
        {["Your city", "Your budget", "Your tastes", "Your order"].map((line) => (
          <span key={line}>{line}</span>
        ))}
      </div>
      <section className="promise">
        <div className="eyebrow">
          <b>01</b>Meet Genie
        </div>
        <Plate meal={meals[5]} />
        <h2>
          Dinner on your mind? <br />
          Tell Genie what you’re craving <br />
          and <em>find your next bite.</em>
        </h2>
        <a className="cta" href="/chat">
          Start a chat &nbsp; ↗
        </a>
      </section>
      <div className="collage" aria-hidden="true">
        <div>
          dig in. <Icon name="herb" />
        </div>
        <div>
          <Plate meal={meals[1]} />
        </div>
        <div>
          First
          <br />
          bite,
          <br />
          then
          <br />
          seconds
          <br />
          seconds
          <br />
          seconds.
        </div>
        <div>
          <span>Made for you</span>
        </div>
        <div>
          <Icon name="pot" />
        </div>
        <div>
          {["prep", "herb", "pick", "serve", "pick", "prep", "pot", "herb", "serve"].map(
            (name, i) => (
              <Icon key={i} name={name} />
            )
          )}
        </div>
        <div>
          <Plate meal={meals[4]} />
        </div>
        <div>t</div>
        <div>
          <Icon name="herb" />
        </div>
      </div>
    </>
  );
}

function Menu() {
  return (
    <section className="menu" id="menu">
      <h2>
        What sounds <em>good?</em>
      </h2>
      <div className="section-intro">
        <p>A little inspiration. Sign in to find out what’s available in your city.</p>
      </div>
      <div className="dishes">
        {meals.slice(0, 6).map((meal) => (
          <article key={meal.id}>
            <div className="dish-art" style={{ backgroundColor: meal.color }}>
              <Plate meal={meal} />
            </div>
            <small>{meal.type}</small>
            <h3>{meal.name}</h3>
            <a className="find-meal" href={"/chat?dish=" + meal.id}>
              Ask Genie &nbsp; ↗
            </a>
          </article>
        ))}
      </div>
    </section>
  );
}

function HowItWorks() {
  return (
    <section id="how" className="how">
      <div className="eyebrow">
        <b>02</b>How it works
      </div>
      <h2>
        From chat <em>to doorstep.</em>
      </h2>
      <div className="steps">
        {steps.map(([title, detail], i) => (
          <article key={title}>
            <Plate meal={meals[[2, 1, 4][i]]} />
            <Icon name={["chatbot", "dish", "cart"][i]} />
            <small>0{i + 1}</small>
            <h3>{title}</h3>
            <p>{detail}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

export function LandingPage() {
  return (
    <main className="landing">
      <Hero />
      <PromiseSection />
      <Menu />
      <HowItWorks />

      <section className="offer">
        {[2, 4, 5, 1].map((index) => (
          <div className="offer-plate" key={index} aria-hidden="true">
            <Plate meal={meals[index]} />
          </div>
        ))}
        <p>Tell Genie what you fancy</p>
        <h2>
          Hungry <em>yet?</em>
        </h2>
        <a className="cta" href="/signup">
          Create an account
        </a>
        <p>
          Already a member?{" "}
          <a href="/login">
            <u>Log in</u>
          </a>
        </p>
      </section>
      <footer>
        <span>© Twiggy Genie</span>
        <a href="#menu">Explore</a>
        <a href="#how">How it works</a>
        <a href="/chat">Ask Genie</a>
        <a href="#home">Back to top ↑</a>
      </footer>
    </main>
  );
}
