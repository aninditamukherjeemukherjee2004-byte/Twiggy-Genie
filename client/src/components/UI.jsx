const paths = {
  scooter:
    "M8 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm13 0a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM8 18h7l3-6-2-7h-3M3 17v-4h6l2 4M4 13V9h5v4m10-1h2",
  cooking: "M4 11h16v6a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3zm0 3H2m18 0h2M8 7V4m4 3V2m4 5V4",
  delivery:
    "M2 5h13v12H2zm13 5h4l3 4v3h-7M6 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm12 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z",
  mic: "M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0Zm-3 6v1a6 6 0 0 0 12 0v-1m-6 7v4m-3 0h6",
  stop: "M6 6h12v12H6Z",
  speaker: "M3 9h4l5-4v14l-5-4H3Zm12 0a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12",
  bag: "M4 7h16l1 14H3L4 7ZM8 9V6a4 4 0 1 1 8 0v3",
  user: "M20 21a8 8 0 0 0-16 0M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  pin: "M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  orders: "M5 22V2l4 2 3-2 3 2 4-2v20l-4-2-3 2-3-2-4 2Zm4-13h6m-6 5h4",
  close: "M6 6l12 12M6 18 18 6",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  send: "M12 20V4m-7 7 7-7 7 7",
  spark:
    "M10 4Q11 13 19 13Q11 14 10 22Q9 14 1 13Q9 12 10 4ZM19 1Q19 5 23 5Q19 5 19 9Q19 5 15 5Q19 5 19 1Z",
  clock: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 6v6l4 2",
  plus: "M5 12h14M12 5v14",
  minus: "M5 12h14",
  shop: "M4 11v10h16V11M2 8l3-5h14l3 5a3.3 3.3 0 0 1-6.67 0 3.33 3.33 0 0 1-6.66 0A3.3 3.3 0 0 1 2 8Zm7 13v-6h6v6",
  refresh: "M20 10a8 8 0 1 0-1 7M20 4v6h-6",
  check: "M4 12l5 5L20 6",
  eye: "M2 12Q12-3 22 12Q12 27 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
};
export function Icon({ name, size = 20 }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      stroke="currentColor"
      fill="none"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function Logo() {
  return (
    <a className="wordmark" href="/">
      Twiggy <em>Genie</em>
    </a>
  );
}

export const diets = {
  veg: "Vegetarian",
  jain: "Jain",
  eggetarian: "Eggetarian",
  nonveg: "Non-veg",
};
export const money = (value) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value);

export function Preferences({ profile }) {
  return (
    <>
      <div className="field-pair">
        <label>
          City
          <input
            name="city"
            autoComplete="address-level2"
            required
            maxLength="300"
            placeholder="e.g. Bengaluru"
            defaultValue={profile?.city}
          />
        </label>
        <label>
          Budget (₹)
          <input
            type="number"
            name="budget"
            min="0"
            step="0.01"
            required
            defaultValue={profile?.budget ?? 500}
          />
        </label>
      </div>
      <label>
        Diet
        <select name="diet" required defaultValue={profile?.diet ?? ""}>
          <option value="" disabled>
            Select your diet
          </option>
          {Object.entries(diets).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Allergies <span>(optional)</span>
        <input
          name="allergens"
          placeholder="e.g. peanuts, milk"
          defaultValue={profile?.allergens.join(", ")}
        />
      </label>
    </>
  );
}

export function preferences(form) {
  return {
    city: form.get("city").trim(),
    diet: form.get("diet"),
    budget: Number(form.get("budget")),
    allergens: form
      .get("allergens")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean),
  };
}
