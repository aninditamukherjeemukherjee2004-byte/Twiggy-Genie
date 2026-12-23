import { useState } from "react";
import { apiFetch } from "../api.js";
import { useApp } from "../state.jsx";

export function ProfilePanel() {
  const { profile, token, refreshWorkspace, logout } = useApp();
  const [diet, setDiet] = useState(profile.diet);
  const [budget, setBudget] = useState(profile.budget);
  const [allergens, setAllergens] = useState(profile.allergens.join(", "));
  const [saving, setSaving] = useState(false);

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch("/profile", {
        method: "PUT",
        token,
        body: {
          diet,
          budget: Number(budget),
          allergens: allergens
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          city: profile.city,
          address: profile.address ?? "City centre",
          location_reference: profile.location_reference ?? "estimated",
          expected_profile_version: profile.profile_version,
        },
      });
      await refreshWorkspace(token);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-xl border border-stone-200 bg-white p-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-stone-900">Profile ({profile.city})</h2>
          <p className="text-xs text-stone-500">
            v{profile.profile_version} · {profile.location_quality}
          </p>
        </div>
        <button
          type="button"
          onClick={logout}
          className="rounded-md bg-stone-100 px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-200"
        >
          Logout
        </button>
      </div>

      <form onSubmit={handleSave} className="mt-3 grid grid-cols-3 gap-2">
        <select
          value={diet}
          onChange={(e) => setDiet(e.target.value)}
          className="rounded-lg border border-stone-300 px-2 py-1.5 text-xs"
        >
          <option value="veg">Veg</option>
          <option value="jain">Jain</option>
          <option value="eggetarian">Eggetarian</option>
          <option value="nonveg">Non-Veg</option>
        </select>
        <input
          type="number"
          min={0}
          step="0.01"
          value={budget}
          onChange={(e) => setBudget(e.target.value)}
          className="rounded-lg border border-stone-300 px-2 py-1.5 text-xs"
        />
        <input
          type="text"
          placeholder="Allergens"
          value={allergens}
          onChange={(e) => setAllergens(e.target.value)}
          className="rounded-lg border border-stone-300 px-2 py-1.5 text-xs"
        />
        <button
          type="submit"
          disabled={saving}
          className="col-span-3 rounded-lg bg-stone-800 py-1.5 text-xs font-medium text-white hover:bg-stone-900 disabled:opacity-50"
        >
          {saving ? "Saving..." : "Update Profile"}
        </button>
      </form>
    </div>
  );
}
