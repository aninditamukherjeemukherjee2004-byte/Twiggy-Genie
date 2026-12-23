import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { apiFetch, streamChat } from "./api.js";

const AppContext = createContext(null);

export function AppProvider({ children }) {
  const [token, setToken] = useState(null);
  const [profile, setProfile] = useState(null);
  const [cart, setCart] = useState(null);
  const [orders, setOrders] = useState([]);
  const [conversationId, setConversationId] = useState(null);
  const [turnVersion, setTurnVersion] = useState(0);
  const [messages, setMessages] = useState([]);
  const [pendingAction, setPendingAction] = useState(null);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState(null);

  const refreshWorkspace = useCallback(async (activeToken = token) => {
    try {
      const [p, c, o] = await Promise.all([
        apiFetch("/profile", { token: activeToken }),
        apiFetch("/cart", { token: activeToken }),
        apiFetch("/orders", { token: activeToken }),
      ]);
      setProfile(p);
      setCart(c);
      setOrders(o.orders ?? []);
      setError(null);
    } catch (err) {
      if (err.status === 401) {
        setProfile(null);
        setCart(null);
        setOrders([]);
      } else {
        setError(err.message);
      }
    }
  }, [token]);

  useEffect(() => {
    void refreshWorkspace(token);
  }, [refreshWorkspace, token]);

  const logout = useCallback(async () => {
    try {
      await apiFetch("/auth/logout", { method: "POST", token });
    } catch {
      // Ignore already-expired sessions on logout
    }
    setToken(null);
    setProfile(null);
    setCart(null);
    setOrders([]);
    setConversationId(null);
    setTurnVersion(0);
    setMessages([]);
    setPendingAction(null);
  }, [token]);

  const sendTurn = useCallback(
    async ({ message, decision }) => {
      setStreaming(true);
      setError(null);
      const turnId = crypto.randomUUID();
      if (message) {
        setMessages((prev) => [...prev, { id: turnId, role: "user", text: message, tools: [] }]);
      }

      const assistantId = `${turnId}-reply`;
      setMessages((prev) => [
        ...prev,
        { id: assistantId, role: "assistant", text: "Thinking...", tools: [], cards: [] },
      ]);

      try {
        await streamChat({
          token,
          body: {
            ...(conversationId ? { conversation_id: conversationId } : {}),
            turn_id: turnId,
            expected_turn_version: turnVersion,
            ...(message ? { message } : { decision }),
          },
          onEvent(evt) {
            if (evt.event_type === "turn_receipt") {
              setConversationId(evt.payload.conversation_id);
              setTurnVersion(evt.payload.turn_version);
            } else if (evt.event_type === "tool_summary") {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, tools: [...m.tools, evt.payload] } : m
                )
              );
            } else if (evt.event_type === "snapshot") {
              if (evt.payload.kind === "cart") {
                setCart(evt.payload.cart);
              } else if (evt.payload.kind === "order") {
                setOrders((prev) => [
                  evt.payload.order,
                  ...prev.filter((o) => o.order_id !== evt.payload.order.order_id),
                ]);
                void refreshWorkspace(token);
              } else if (evt.payload.kind === "search") {
                const dishes = evt.payload.result.restaurants.flatMap((r) =>
                  r.dishes.map((d) => ({ ...d, restaurant_name: r.name }))
                );
                setMessages((prev) =>
                  prev.map((m) => (m.id === assistantId ? { ...m, cards: dishes.slice(0, 6) } : m))
                );
              }
            } else if (evt.event_type === "decision_request") {
              setPendingAction(evt.payload);
            } else if (evt.event_type === "message") {
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantId ? { ...m, text: evt.payload.text } : m))
              );
            } else if (evt.event_type === "error") {
              setError(evt.payload.safe_message);
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, text: evt.payload.safe_message, isError: true } : m
                )
              );
            } else if (evt.event_type === "done") {
              setTurnVersion(evt.payload.turn_version);
            }
          },
        });
      } catch (err) {
        setError(err.message);
      } finally {
        setStreaming(false);
      }
    },
    [conversationId, refreshWorkspace, token, turnVersion]
  );

  return (
    <AppContext.Provider
      value={{
        token,
        setToken,
        profile,
        setProfile,
        cart,
        setCart,
        orders,
        setOrders,
        messages,
        pendingAction,
        setPendingAction,
        turnVersion,
        streaming,
        error,
        setError,
        refreshWorkspace,
        logout,
        sendTurn,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  return useContext(AppContext);
}
