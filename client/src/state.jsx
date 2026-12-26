import { createContext, useContext, useState, useRef, useEffect, useCallback } from "react";
import { apiFetch } from "./api.js";
import {
  canApprove,
  typedApproval,
  hasAddress,
  nextOrderPollDelay,
  runTurn,
  updateReply,
} from "./features/chat/turn.js";

const AppContext = createContext(null);
export const useApp = () => useContext(AppContext);

export function AppProvider({ children }) {
  const [profile, setProfile] = useState(null);
  const [cart, setCart] = useState(null);
  const [orders, setOrders] = useState([]);
  const [messages, setMessages] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [panel, setPanel] = useState(location.hash === "#cart" ? "cart" : null);
  const [tab, setTab] = useState("cart");
  const session = useRef(null);
  const lock = useRef(false);
  const conversation = useRef({ version: 0 });

  const request = useCallback(
    (path, options) => apiFetch(path, { ...options, token: session.current }),
    []
  );
  const refresh = useCallback(async () => {
    const [p, c, o] = await Promise.all([
      request("/profile"),
      request("/cart"),
      request("/orders"),
    ]);
    setProfile(p);
    setCart(c);
    setOrders(o.orders);
    return c;
  }, [request]);

  useEffect(() => {
    let ignored = false;
    async function start() {
      try {
        const p = await request("/profile");
        if (ignored) return;
        setProfile(p);
        const [c, o] = await Promise.all([request("/cart"), request("/orders")]);
        if (!ignored) {
          setCart(c);
          setOrders(o.orders);
        }
      } catch (e) {
        if (!ignored && e.status !== 401) setError(e.message);
      } finally {
        if (!ignored) setLoading(false);
      }
    }
    if (location.pathname === "/eval") setLoading(false);
    else void start();
    return () => {
      ignored = true;
    };
  }, [request]);

  useEffect(() => {
    if (!profile) return;
    const delay = nextOrderPollDelay(orders);
    if (delay === null) return;
    let cancelled = false;
    let inFlight = false;
    async function pollOrders() {
      if (cancelled || inFlight) return;
      clearTimeout(timer);
      if (lock.current) {
        timer = setTimeout(pollOrders, 1000);
        return;
      }
      inFlight = true;
      try {
        const next = await request("/orders");
        if (!cancelled) setOrders(next.orders);
      } catch {
        if (!cancelled) timer = setTimeout(pollOrders, 5000);
      } finally {
        inFlight = false;
      }
    }
    let timer = setTimeout(pollOrders, delay);
    const onFocus = () => void pollOrders();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [profile, orders, request]);

  // Serialize user writes, including the time between receiving a decision and stream completion.
  async function perform(task, { reconcile = true, auth = false } = {}) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (e) {
      if (e.status === 401 && !auth) {
        location.replace("/login");
        return;
      }
      let reason = e.message;
      if (reconcile) {
        setActiveId(null);
        try {
          await refresh();
        } catch {
          reason += " Couldn’t refresh your cart. Check orders before trying again.";
        }
      }
      setError(reason);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function authenticate(mode, fields) {
    return perform(
      async () => {
        const result = await request(mode === "eval" ? "/eval/token" : "/auth/" + mode, {
          method: "POST",
          body: fields,
        });
        if (result.token) session.current = result.token;
        if (result.profile) setProfile(result.profile);
        await refresh();
      },
      { reconcile: false, auth: true }
    );
  }

  function logout() {
    return perform(
      async () => {
        await request("/auth/logout", { method: "POST" });
        location.replace("/login");
      },
      { reconcile: false }
    );
  }

  function editCart(path, method, fields = {}) {
    return perform(async () => {
      setActiveId(null);
      const next = await request("/cart" + path, {
        method,
        body: {
          ...fields,
          expected_cart_version: cart.cart_version,
          operation_id: crypto.randomUUID(),
        },
      });
      setCart(next);
      setTab("cart");
    });
  }

  async function turn(
    message,
    decision,
    priorPreview,
    addressReady = hasAddress(profile),
    voice = false,
    language
  ) {
    const id = crypto.randomUUID();
    const { id: conversationId, version } = conversation.current;
    const body = {
      conversation_id: conversationId,
      turn_id: id,
      expected_turn_version: version,
      message,
      decision,
      language,
    };
    let reply = { id, question: message, tools: [], pending: true, voice, language };
    let needsRefresh = false;
    setActiveId(null);
    setMessages((prev) => [...prev, reply]);
    function publish(next) {
      reply = next;
      setMessages((prev) => prev.map((item) => (item.id === id ? next : item)));
    }
    try {
      await runTurn({
        body,
        token: session.current,
        onEvent(type, data) {
          if (type === "turn_receipt")
            conversation.current = { id: data.conversation_id, version: data.turn_version };
          if (type === "done") conversation.current.version = data.turn_version;
          if (type === "snapshot") {
            if (data.kind === "cart" && data.cart?.items) setCart(data.cart);
            if (data.kind === "preview") setCart(data.preview.cart);
            if (data.kind === "order") {
              needsRefresh = true;
              setTab("orders");
              setOrders((prev) => [
                data.order,
                ...prev.filter((o) => o.order_id !== data.order.order_id),
              ]);
            }
          }
          if (type === "decision_request" && data.kind === "challenge")
            reply = { ...reply, preview: priorPreview };
          publish(updateReply(reply, type, data));
        },
      });
      publish({ ...reply, pending: false });
      if (reply.action && !reply.error) {
        if (!addressReady) {
          setPanel("address");
        } else setActiveId(id);
      }
      if (needsRefresh || reply.error) await refresh();
    } catch (e) {
      if (e.payload?.current_version !== undefined)
        conversation.current.version = e.payload.current_version;
      if (e.status === 404) conversation.current = { version: 0 };
      publish({
        ...reply,
        pending: false,
        action: null,
        error: "Check your cart and orders before retrying.",
      });
      throw e;
    }
  }

  function send(text, { voice = false, language } = {}) {
    const message = text.trim();
    if (!message) return;
    const latest = messages.at(-1);
    if (
      typedApproval(message, latest, activeId, voice) &&
      canApprove(profile, cart, latest.preview, latest.action)
    ) {
      return decide(latest, "accept");
    }
    if (/^preview(\s+order)?$/i.test(message) && !hasAddress(profile)) {
      setPanel("address");
      return;
    }
    return perform(() => turn(message, undefined, undefined, hasAddress(profile), voice, language));
  }

  function decide(reply, choice) {
    if (activeId !== reply.id || !canApprove(profile, cart, reply.preview, reply.action)) return;
    const decision = {
      event_id: crypto.randomUUID(),
      pending_action_id: reply.action.pending_action_id,
      expected_turn_version: conversation.current.version,
      choice,
    };
    return perform(() =>
      turn(undefined, decision, reply.preview, hasAddress(profile), false, reply.language)
    );
  }

  function saveProfile(fields, checkout = false) {
    return perform(async () => {
      setActiveId(null);
      let next = cart;
      if (!checkout || fields.address !== profile.address) {
        const changingCity =
          fields.city && fields.city.toLowerCase() !== profile.city.toLowerCase();
        await request("/profile", {
          method: "PUT",
          body: {
            city: profile.city,
            diet: profile.diet,
            budget: profile.budget,
            allergens: profile.allergens,
            address: changingCity ? "City centre" : profile.address || "City centre",
            location_reference:
              changingCity || fields.address
                ? "estimated"
                : profile.location_reference || "estimated",
            expected_profile_version: profile.profile_version,
            ...fields,
          },
        });
        next = await refresh();
      }
      setPanel(null);
      if (checkout) {
        if (!next.can_preview) {
          setPanel("cart");
          setTab("cart");
          return;
        }
        await turn("preview", undefined, undefined, true);
      }
    });
  }

  function cancelOrder(order) {
    return perform(async () => {
      await request("/orders/" + encodeURIComponent(order.order_id) + "/cancel", {
        method: "POST",
        body: { expected_status_version: order.status_version, operation_id: crypto.randomUUID() },
      });
      await refresh();
    });
  }

  return (
    <AppContext.Provider
      value={{
        profile,
        cart,
        orders,
        messages,
        loading,
        busy,
        error,
        setError,
        panel,
        setPanel,
        tab,
        setTab,
        activeId,
        authenticate,
        logout,
        send,
        requestVoice: request,
        decide,
        editCart,
        saveProfile,
        cancelOrder,
        reload: () => perform(refresh, { reconcile: false }),
      }}
    >
      {children}
    </AppContext.Provider>
  );
}
