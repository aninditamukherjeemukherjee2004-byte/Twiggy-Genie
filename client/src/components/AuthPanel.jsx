import { useState } from "react";
import { apiFetch } from "../api.js";
import { useApp } from "../state.jsx";

export function AuthPanel() {
  const { setToken, setProfile, refreshWorkspace } = useApp();
  const [mode, setMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [diet, setDiet] = useState("veg");
  const [city, setCity] = useState("Bengaluru");
  const [budget, setBudget] = useState(500);
  const [allergens, setAllergens] = useState("");
  const [err, setErr] = useState(null);

  async function handleSubmit(e) {
    e.preventDefault();
    setErr(null);
    const parsedAllergens = allergens
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      if (mode === "eval") {
        const res = await apiFetch("/eval/token", {
          method: "POST",
          body: { diet, city, budget: Number(budget), allergens: parsedAllergens },
        });
        setToken(res.token);
        await refreshWorkspace(res.token);
      } else if (mode === "signup") {
        const res = await apiFetch("/auth/signup", {
          method: "POST",
          body: {
            email,
            password,
            diet,
            city,
            budget: Number(budget),
            allergens: parsedAllergens,
            address: "City centre",
          },
        });
        setProfile(res.profile);
        await refreshWorkspace(null);
      } else {
        const res = await apiFetch("/auth/login", {
          method: "POST",
          body: { email, password },
        });
        setProfile(res.profile);
        await refreshWorkspace(null);
      }
    } catch (error) {
      setErr(error.message);
    }
  }

  return (
    <div className="mx-auto mt-12 max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-sm">
      <h1 className="text-xl font-semibold text-stone-900">Twiggy Genie</h1>
      <p className="mt-1 text-sm text-stone-500">Sign in, create an account, or mint an eval session.</p>

      <div className="mt-4 flex gap-2">
        {["login", "signup", "eval"].map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium capitalize ${
              mode === m ? "bg-amber-600 text-white" : "bg-stone-100 text-stone-700"
            }`}
          >
            {m}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="mt-4 space-y-3">
        {mode !== "eval" && (
          <>
            <input
              type="email"
              required
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
            />
            <input
              type="password"
              required
              minLength={12}
              placeholder="Password (min 12 chars)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
            />
          </>
        )}

        {mode !== "login" && (
          <div className="grid grid-cols-2 gap-2">
            <select
              value={diet}
              onChange={(e) => setDiet(e.target.value)}
              className="rounded-lg border border-stone-300 px-3 py-2 text-sm"
            >
              <option value="veg">Veg</option>
              <option value="jain">Jain</option>
              <option value="eggetarian">Eggetarian</option>
              <option value="nonveg">Non-Veg</option>
            </select>
            <input
              type="text"
              placeholder="City (e.g. Bengaluru)"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="rounded-lg border border-stone-300 px-3 py-2 text-sm"
            />
            <input
              type="number"
              min={0}
              step="0.01"
              placeholder="Budget INR"
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              className="rounded-lg border border-stone-300 px-3 py-2 text-sm"
            />
            <input
              type="text"
              placeholder="Allergens (comma-sep)"
              value={allergens}
              onChange={(e) => setAllergens(e.target.value)}
              className="rounded-lg border border-stone-300 px-3 py-2 text-sm"
            />
          </div>
        )}

        {err && <p className="text-sm text-red-600">{err}</p>}

        <button
          type="submit"
          className="w-full rounded-lg bg-amber-600 py-2 text-sm font-semibold text-white hover:bg-amber-700"
        >
          Continue
        </button>
      </form>
    </div>
  );
}
