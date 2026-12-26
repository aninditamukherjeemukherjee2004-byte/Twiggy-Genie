import { useEffect, useRef } from "react";
import { AuthPanel } from "./components/AuthPanel.jsx";
import { CartPanel } from "./components/CartPanel.jsx";
import { ChatPanel } from "./components/ChatPanel.jsx";
import { ProfilePanel } from "./components/ProfilePanel.jsx";
import { Icon, Logo } from "./components/UI.jsx";
import { LandingPage } from "./landing/LandingPage.jsx";
import { AppProvider, useApp } from "./state.jsx";
import "./genie.css";

function Notice() {
  const { error, setError } = useApp();
  return error ? (
    <div role="alert" className="notice">
      {error}
      <button aria-label="Dismiss" onClick={() => setError("")}>
        <Icon name="close" size={17} />
      </button>
    </div>
  ) : null;
}

function Overlay() {
  const { panel, setPanel } = useApp();
  const dialog = useRef(null);
  useEffect(() => {
    const el = dialog.current;
    if (panel) el.showModal();
    else el.close();
  }, [panel]);
  return (
    <dialog
      ref={dialog}
      className={"sheet " + (panel === "cart" ? "cart-sheet" : "")}
      aria-label={
        panel === "address"
          ? "Delivery address"
          : panel === "profile"
            ? "Your profile"
            : "Cart and orders"
      }
      onCancel={() => setPanel(null)}
      onClick={(e) => {
        if (e.target === dialog.current) setPanel(null);
      }}
    >
      {panel && (
        <div className="sheet-body">
          <button className="circle close" aria-label="Close" onClick={() => setPanel(null)}>
            <Icon name="close" />
          </button>
          <Notice />
          {panel === "cart" ? (
            <CartPanel />
          ) : (
            <ProfilePanel key={panel} checkout={panel === "address"} />
          )}
        </div>
      )}
    </dialog>
  );
}

function Workspace() {
  const { profile, loading, cart, setPanel, setTab, panel, reload, busy } = useApp();
  const path = location.pathname;
  const mode = path === "/signup" ? "signup" : path === "/eval" ? "eval" : "login";
  useEffect(() => {
    if (loading) return;
    const route = profile ? "/chat" : "/" + mode;
    if (path !== route) history.replaceState(null, "", route + location.search + location.hash);
    document.title =
      (profile ? "Chat" : mode === "signup" ? "Sign up" : "Log in") + " · Twiggy Genie";
  }, [loading, profile, path, mode]);
  if (loading)
    return (
      <main className="loading">
        <Logo />
        <p>Opening Genie…</p>
      </main>
    );
  if (!profile) return <AuthPanel mode={mode} />;
  const count = cart?.items.reduce((sum, d) => sum + d.quantity, 0) ?? 0;
  return (
    <main className="genie">
      <header className="genie-bar">
        <Logo />
        <button className="location" onClick={() => setPanel("profile")}>
          <Icon name="pin" size={17} />
          {profile.city}
        </button>
        <button
          className="cart-trigger"
          aria-label={"Cart, " + count + " items"}
          onClick={() => {
            setTab("cart");
            setPanel("cart");
          }}
        >
          <Icon name="bag" />
          {count}
        </button>
        <button className="account" aria-label="Your profile" onClick={() => setPanel("profile")}>
          <Icon name="user" />
          <span>Profile</span>
        </button>
      </header>
      <div className="workspace">
        <div className="conversation">
          {!panel && <Notice />}
          {cart ? (
            <ChatPanel />
          ) : (
            <button disabled={busy} className="primary" onClick={reload}>
              Reload cart and orders
            </button>
          )}
        </div>
        <aside className="sidebar">{cart && panel !== "cart" && <CartPanel />}</aside>
      </div>
      <Overlay />
    </main>
  );
}

export function App() {
  if (!["/login", "/chat", "/signup", "/workspace", "/eval"].includes(location.pathname))
    return <LandingPage />;
  return (
    <AppProvider>
      <Workspace />
    </AppProvider>
  );
}
