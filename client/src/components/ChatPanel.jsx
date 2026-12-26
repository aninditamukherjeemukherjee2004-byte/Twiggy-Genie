import { useState, useEffect, useRef } from "react";
import { useApp } from "../state.jsx";
import { canApprove, hasAddress } from "../features/chat/turn.js";
import { Icon, money } from "./UI.jsx";
import { Results } from "./Results.jsx";
import { Receipt, Summary } from "./OrderPanel.jsx";
import { Plate, meals } from "../landing/Plate.jsx";
import { usePlayback, useRecorder } from "../features/chat/useVoice.js";

const progress = {
  search_restaurants: "Finding restaurants",
  get_menu: "Reading the menu",
  set_order_constraints: "Checking preferences",
  add_to_cart: "Adding your dish",
  view_cart: "Checking the cart",
  preview_order: "Reviewing your order",
  placing_order: "Placing order",
  place_order: "Order placement",
  track_order: "Checking order status",
  cancel_order: "Cancelling order",
  clear_cart: "Clearing cart",
};

function Welcome({ choose }) {
  const { profile } = useApp();
  return (
    <div className="welcome">
      <div className="welcome-mark">
        <Icon name="spark" size={40} />
      </div>
      <h1>
        What are you <em>craving?</em>
      </h1>
      <p>Tell me what sounds good. I’ll find dishes in {profile.city} that fit your preferences.</p>
      <div className="suggestions">
        {[
          [0, "Crispy dosa", "Masala Dosa"],
          [4, "Paneer favourites", "Paneer"],
          [3, "Veg thali", "Veg Thali"],
        ].map(([index, title, prompt]) => (
          <button key={index} onClick={() => choose(prompt)}>
            <Plate meal={meals[index]} />
            <span>{title}</span>
            <Icon name="arrow" size={18} />
          </button>
        ))}
      </div>
    </div>
  );
}

function Approval({ reply }) {
  const { profile, cart, activeId, decide, busy, setPanel } = useApp();
  const { preview, action } = reply;
  const [, tick] = useState(0);
  const active = activeId === reply.id;
  useEffect(() => {
    if (!active) return;
    const expiry = Math.min(
      Date.parse(preview.expires_at),
      Date.parse(action?.challenge?.expires_at) || Infinity
    );
    const timer = setTimeout(() => tick((n) => n + 1), Math.max(expiry - Date.now() + 50, 0));
    return () => clearTimeout(timer);
  }, [active, preview, action]);
  if (reply.pending) return null;
  if (!hasAddress(profile))
    return (
      <button className="add" onClick={() => setPanel("address")}>
        Add delivery address
      </button>
    );
  const ready = active && canApprove(profile, cart, preview, action);
  const challenge = action?.kind === "challenge";
  return (
    <article className="receipt preview">
      <h3>{challenge ? "Heads-up! Over ₹2,000" : "Review your order"}</h3>
      <Summary value={preview.cart} />
      <p>
        {preview.masked_destination} · ETA {preview.eta_minutes} min
      </p>
      {ready ? (
        <>
          <small>
            {challenge
              ? `Your total is ${money(preview.cart.total)}, which is over ₹2,000 — just type “yes” or tap Confirm again if you're sure!`
              : "Type “yes” or use the button below to confirm."}
          </small>
          <div className="row">
            <button className="quiet" disabled={busy} onClick={() => decide(reply, "decline")}>
              Decline
            </button>
            <button className="primary" disabled={busy} onClick={() => decide(reply, "accept")}>
              {challenge
                ? "Confirm again"
                : preview.requires_high_value_ack
                  ? "Continue"
                  : "Place order"}{" "}
              · {money(preview.cart.total)}
            </button>
          </div>
        </>
      ) : (
        <small>
          {active ? "Preview expired. Start checkout again." : "This preview is closed."}
        </small>
      )}
    </article>
  );
}

function spokenReply(reply, addressReady) {
  if (reply.pending) return "";
  const hinglish = reply.language === "hinglish";
  if (reply.error) return reply.error;
  if (reply.preview && !addressReady) {
    return hinglish
      ? "Order review के लिए पहले delivery address add करें।"
      : "Add your delivery address to review the order.";
  }
  if (reply.restaurants) {
    const dishes = reply.restaurants.flatMap((restaurant) => restaurant.dishes);
    const selected = dishes.filter((dish) => reply.selected?.includes(dish.evidence_id));
    const picks = (selected.length ? selected : dishes).slice(0, 2);
    if (!picks.length)
      return hinglish ? "कोई matching dish नहीं मिली।" : "No matching dishes found.";
    const names = picks.map(
      (dish) => `${dish.display_name}, ${dish.price} ${hinglish ? "रुपये" : "rupees"}`
    );
    return (hinglish ? "ये options मिले। " : "Here are some options. ") + names.join(". ") + ".";
  }
  return reply.text ?? "";
}

function Answer({ reply, playback, speech, recording }) {
  const { orders } = useApp();
  const order = reply.order && orders.find((o) => o.order_id === reply.order.order_id);
  const step = progress[reply.step] || "Thinking";
  return (
    <div className="exchange">
      {reply.question && (
        <p className="bubble">
          {reply.question === "preview" ? "Review my order" : reply.question}
        </p>
      )}
      <div className="answer">
        <div className="speaker">
          <span className="genie-avatar">
            <Icon name="spark" size={19} />
          </span>
          Genie
        </div>
        {reply.tools.length > 0 && (
          <details className="tools">
            <summary>
              {reply.tools.length} {reply.tools.length === 1 ? "step" : "steps"} ·{" "}
              {reply.tools.every((t) => t.ok) ? "Completed" : "Needs attention"}
            </summary>
            {reply.tools.map((tool, i) => (
              <p key={i}>
                {progress[tool.tool] ?? tool.tool.replaceAll("_", " ")} ·{" "}
                {tool.ok ? "Done" : (tool.code ?? "Failed")}
              </p>
            ))}
          </details>
        )}
        {reply.pending && (
          <p className="genie-thinking" role="status">
            {step}
            <span aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          </p>
        )}
        {reply.error && <p className="notice">{reply.error}</p>}
        {reply.text &&
          (!reply.preview || reply.action?.kind === "challenge") &&
          !(reply.restaurants && reply.fallback && reply.language !== "hinglish") && (
            <p>{reply.text}</p>
          )}
        {reply.restaurants && <Results reply={reply} />}
        {reply.cart?.items?.length > 0 && !reply.restaurants && !reply.preview && (
          <article className="receipt">
            <h3>Cart summary</h3>
            <Summary value={reply.cart} />
          </article>
        )}
        {reply.preview && <Approval reply={reply} />}
        {reply.order && <Receipt order={order ?? reply.order} />}
        {speech && (
          <button
            className="voice-play"
            type="button"
            disabled={recording}
            onClick={() =>
              playback.activeId === reply.id
                ? playback.stop()
                : playback.play(reply.id, speech, reply.language ?? "en")
            }
          >
            <Icon name={playback.activeId === reply.id ? "stop" : "speaker"} size={16} />
            {playback.activeId === reply.id ? "Stop audio" : "Play reply"}
          </button>
        )}
      </div>
    </div>
  );
}

export function ChatPanel() {
  const { messages, busy, send, requestVoice, profile } = useApp();
  const [input, setInput] = useState(() => {
    const meal = meals.find((m) => m.id === new URLSearchParams(location.search).get("dish"));
    return meal?.name ?? "";
  });
  const field = useRef(null);
  const feed = useRef(null);
  const handledVoiceReply = useRef(null);
  const [voiceDraft, setVoiceDraft] = useState(false);
  const [muted, setMuted] = useState(false);
  const playback = usePlayback(requestVoice);
  const recorder = useRecorder(
    requestVoice,
    (transcript) => {
      setInput((current) => [current.trim(), transcript].filter(Boolean).join("\n").slice(0, 2000));
      setVoiceDraft(true);
      field.current.focus();
    },
    playback.stop
  );
  const recording = recorder.phase !== "idle";
  const latest = messages.at(-1);

  useEffect(() => {
    if (!latest?.voice || latest.pending || handledVoiceReply.current === latest.id) return;
    handledVoiceReply.current = latest.id;
    const speech = spokenReply(latest, hasAddress(profile));
    if (speech && !muted && !recording) {
      void playback.play(latest.id, speech, latest.language ?? "en");
    }
  }, [latest, muted, playback, profile, recording]);
  useEffect(() => {
    const div = feed.current;
    if (messages.length) div.scrollTop = div.lastElementChild.offsetTop - 18;
  }, [messages.length, messages.at(-1)?.pending]);
  function submit(e) {
    e.preventDefault();
    if (!input.trim() || busy || recording) return;
    playback.stop();
    send(input, { voice: voiceDraft });
    setInput("");
    setVoiceDraft(false);
  }
  return (
    <>
      <header className="chat-heading">
        <span className="genie-avatar">
          <Icon name="spark" size={20} />
        </span>
        <div>
          <strong>Genie Chat</strong>
          <small>English and Hinglish · Type or speak</small>
        </div>
      </header>
      <div className="feed" ref={feed} aria-label="Conversation">
        {!messages.length && (
          <Welcome
            choose={(value) => {
              setInput(value);
              setVoiceDraft(false);
              field.current.focus();
            }}
          />
        )}
        {messages.map((reply) => (
          <Answer
            key={reply.id}
            reply={reply}
            playback={playback}
            speech={spokenReply(reply, hasAddress(profile))}
            recording={recording}
          />
        ))}
      </div>
      <div className="compose-wrap">
        <div className="voice-controls">
          <span role="status">
            {recorder.notice ||
              playback.notice ||
              (recording
                ? {
                    permission: "Waiting for microphone…",
                    recording: "Listening…",
                    transcribing: "Transcribing…",
                  }[recorder.phase]
                : voiceDraft
                  ? "Review the transcript before sending."
                  : "")}
          </span>
          {recording && (
            <button type="button" onClick={recorder.cancel}>
              Cancel recording
            </button>
          )}
          <button
            type="button"
            aria-pressed={muted}
            onClick={() => {
              if (!muted) playback.stop();
              setMuted(!muted);
            }}
          >
            {muted ? "Autoplay off" : "Autoplay on"}
          </button>
        </div>
        <form className="composer" onSubmit={submit}>
          <textarea
            rows="1"
            aria-label="Message Genie"
            ref={field}
            maxLength={2000}
            placeholder="Ask Genie for a dish or restaurant…"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              if (!e.target.value.trim()) setVoiceDraft(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit(e);
              }
            }}
          />
          <button
            className="mic-button"
            type="button"
            disabled={busy || (recording && recorder.phase !== "recording")}
            aria-label={recorder.phase === "recording" ? "Stop recording" : "Record voice message"}
            onClick={recorder.phase === "recording" ? recorder.stop : recorder.start}
          >
            <Icon name={recorder.phase === "recording" ? "stop" : "mic"} size={21} />
          </button>
          <button disabled={busy || recording || !input.trim()} aria-label="Send message">
            <Icon name="send" size={24} />
          </button>
        </form>
        <small>Check ingredients and allergens with the restaurant before ordering.</small>
      </div>
    </>
  );
}
