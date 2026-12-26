import { useApp } from "../state.jsx";
import { hasAddress } from "../features/chat/turn.js";
import { Icon, Preferences, preferences } from "./UI.jsx";

export function ProfilePanel({ checkout }) {
  const { profile, busy, logout, saveProfile } = useApp();
  function submit(e) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    if (!checkout) {
      saveProfile(preferences(data));
      return;
    }
    const address = data.get("address").trim();
    if (!hasAddress({ address })) {
      const input = e.currentTarget.elements.address;
      input.setCustomValidity("Enter your street address.");
      input.reportValidity();
      return;
    }
    saveProfile({ address }, true);
  }
  return (
    <form className="form-stack" onSubmit={submit}>
      <h2>{checkout ? "Delivery address" : "Your profile"}</h2>
      {checkout ? (
        <>
          <p>
            Delivering in <strong>{profile.city}</strong>.{" "}
            {profile.location_quality !== "verified" &&
              "Delivery times are estimated from your city."}
          </p>
          <label>
            Street address
            <textarea
              name="address"
              placeholder="Flat or house, street and locality"
              autoComplete="street-address"
              required
              maxLength={300}
              defaultValue={hasAddress(profile) ? profile.address : ""}
              onInput={(e) => e.target.setCustomValidity("")}
            />
          </label>
          <p>
            This address will be saved to your profile. You’ll review the total before placing your
            order.
          </p>
        </>
      ) : (
        <>
          <Preferences profile={profile} />
          {hasAddress(profile) && <p>Changing your city clears your saved delivery address.</p>}
        </>
      )}
      <button className="primary" disabled={busy}>
        {busy ? "Saving…" : checkout ? "Review order" : "Save preferences"}
        <Icon name="arrow" />
      </button>
      {!checkout && (
        <button type="button" className="quiet" disabled={busy} onClick={logout}>
          Log out
        </button>
      )}
    </form>
  );
}
