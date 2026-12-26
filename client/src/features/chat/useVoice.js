import { useEffect, useRef, useState } from "react";

const formats = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];

export function useRecorder(request, onTranscript, onStart) {
  const [phase, setPhase] = useState("idle");
  const [notice, setNotice] = useState("");
  const recording = useRef(null);

  function release(active) {
    clearTimeout(active.timer);
    active.stream?.getTracks().forEach((track) => track.stop());
  }

  function discard() {
    const active = recording.current;
    if (!active) return;
    recording.current = null;
    active.abort.abort();
    if (active.recorder?.state === "recording") active.recorder.stop();
    release(active);
  }

  useEffect(() => discard, []);

  async function start() {
    if (recording.current) return;
    const format = formats.find((type) => window.MediaRecorder?.isTypeSupported(type));
    if (!navigator.mediaDevices?.getUserMedia || !format) {
      setNotice("Voice recording is unavailable here. You can type in English or Hinglish.");
      return;
    }
    const active = { abort: new AbortController() };
    recording.current = active;
    onStart();
    setNotice("");
    setPhase("permission");
    try {
      active.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (recording.current !== active) {
        release(active);
        return;
      }
      const recorder = new MediaRecorder(active.stream, { mimeType: format });
      const chunks = [];
      active.recorder = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onerror = () => {
        if (recording.current !== active) return;
        discard();
        setPhase("idle");
        setNotice("Recording stopped unexpectedly. Try again or type your message.");
      };
      recorder.onstop = async () => {
        release(active);
        if (recording.current !== active) return;
        setPhase("transcribing");
        try {
          const body = new Blob(chunks, { type: format });
          if (!body.size) throw new Error("No audio recorded. Try again or type your message.");
          const result = await request("/voice/transcribe", {
            method: "POST",
            body,
            signal: active.abort.signal,
          });
          if (recording.current === active) onTranscript(result.text);
        } catch (error) {
          if (recording.current === active) setNotice(error.message);
        } finally {
          if (recording.current === active) {
            recording.current = null;
            setPhase("idle");
          }
        }
      };
      recorder.start();
      active.timer = setTimeout(() => {
        if (recorder.state === "recording") recorder.stop();
      }, 20000);
      setPhase("recording");
    } catch {
      if (recording.current !== active) return;
      discard();
      setPhase("idle");
      setNotice("Microphone unavailable. Check permissions or type your message.");
    }
  }

  return {
    phase,
    notice,
    start,
    stop: () => {
      const recorder = recording.current?.recorder;
      if (recorder?.state === "recording") recorder.stop();
    },
    cancel: () => {
      discard();
      setPhase("idle");
      setNotice("");
    },
  };
}

export function usePlayback(request) {
  const [activeId, setActiveId] = useState(null);
  const [notice, setNotice] = useState("");
  const playback = useRef(null);
  const lastAudio = useRef(null);
  const cloudRetryAt = useRef(0);

  function release() {
    const current = playback.current;
    playback.current = null;
    current?.abort.abort();
    current?.audio?.pause();
    if (current?.utterance) window.speechSynthesis?.cancel();
  }

  useEffect(() => release, []);

  function stop() {
    release();
    setActiveId(null);
  }

  async function play(id, text, language) {
    stop();
    setNotice("");
    const current = { abort: new AbortController() };
    playback.current = current;
    setActiveId(id);
    function finish(message = "") {
      if (playback.current !== current) return;
      playback.current = null;
      setActiveId(null);
      if (message) setNotice(message);
    }
    let audio = lastAudio.current?.id === id ? lastAudio.current.data : null;
    if (!audio && Date.now() >= cloudRetryAt.current) {
      try {
        const result = await request("/voice/speak", {
          method: "POST",
          body: { text: text.slice(0, 1000), language },
          signal: current.abort.signal,
        });
        if (playback.current !== current) return;
        audio = result.audio;
        lastAudio.current = { id, data: audio };
      } catch {
        if (playback.current !== current) return;
        cloudRetryAt.current = Date.now() + 60000;
      }
    }
    if (audio) {
      const player = new Audio("data:audio/mpeg;base64," + audio);
      current.audio = player;
      player.onended = () => finish();
      player.onerror = () => finish("Audio couldn't play. The written reply is available.");
      try {
        await player.play();
      } catch (error) {
        finish(
          error.name === "NotAllowedError"
            ? "Tap Play on the reply to hear it."
            : "Audio couldn't play. Tap Play to try again."
        );
      }
      return;
    }

    const speech = window.speechSynthesis;
    const locale = language === "hinglish" ? "hi-IN" : "en-IN";
    const voices = speech?.getVoices() ?? [];
    const voice =
      voices.find((option) => option.lang.toLowerCase() === locale.toLowerCase()) ??
      voices.find((option) => option.lang.toLowerCase().startsWith(locale.slice(0, 2)));
    if (!voice || !window.SpeechSynthesisUtterance) {
      finish("No suitable browser voice is available. You can read Genie's reply.");
      return;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    current.utterance = utterance;
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.onend = () => finish();
    utterance.onerror = () => finish("Tap Play on the reply to try again.");
    speech.speak(utterance);
  }
  return { play, stop, activeId, notice };
}
