import { useState } from "react";
import { useApp } from "../state.jsx";
import { Plate, meals } from "../landing/Plate.jsx";
import { Logo, Icon, Preferences, preferences } from "./UI.jsx";

export function AuthPanel({ mode }) {
  const { busy, error, authenticate } = useApp();
  const [visible, setVisible] = useState(false);
  const signup = mode === "signup",
    evaluation = mode === "eval";
  function submit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    authenticate(mode, {
      ...(!evaluation && { email: data.get("email").trim(), password: data.get("password") }),
      ...(mode !== "login" && preferences(data)),
    });
  }
  return (
    <main className="auth-page">
      <div className="auth-art">
        <Logo />
        <h2>
          Good food,
          <br />
          <em>your way.</em>
        </h2>
        <div className="art-plates">
          {[4, 3, 0].map((index) => (
            <Plate key={index} meal={meals[index]} label />
          ))}
        </div>
        <Icon name="spark" size={68} />
      </div>
      <section className="auth-fields">
        <form onSubmit={submit} className="form-stack">
          <h1>{signup ? "Create account" : evaluation ? "Test session" : "Welcome back"}</h1>
          <p>
            {signup
              ? "Set your preferences so Genie can find food that fits."
              : evaluation
                ? "Start an evaluation with a temporary access token."
                : "Log in to find your next meal."}
          </p>
          {!evaluation && (
            <>
              <label>
                Email
                <input
                  required
                  type="email"
                  maxLength="254"
                  name="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                />
              </label>
              <label>
                Password <span>(12+ characters)</span>
                <div className="password">
                  <input
                    required
                    minLength="12"
                    maxLength="256"
                    name="password"
                    type={visible ? "text" : "password"}
                    autoComplete={signup ? "new-password" : "current-password"}
                    placeholder={signup ? "Create a password" : "Enter your password"}
                  />
                  <button
                    type="button"
                    aria-label={visible ? "Hide password" : "Show password"}
                    aria-pressed={visible}
                    onClick={() => setVisible(!visible)}
                  >
                    <Icon name="eye" />
                  </button>
                </div>
              </label>
            </>
          )}
          {mode !== "login" && <Preferences />}
          {error && (
            <div className="notice" role="alert">
              {error}
            </div>
          )}
          <button disabled={busy} className="primary">
            {busy ? "Please wait…" : signup ? "Sign up" : evaluation ? "Start session" : "Log in"}{" "}
            <Icon name="arrow" />
          </button>
          <p className="switch">
            {signup ? "Already a member? " : "New to Twiggy? "}
            <a href={(signup ? "/login" : "/signup") + location.search + location.hash}>
              {signup ? "Log in" : "Sign up"}
            </a>
          </p>
        </form>
      </section>
    </main>
  );
}
