import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import LogoMark from "./LogoMark";
import { sendLandingChatMessage } from "./api";
import type { ChatMessage } from "./types";

const QUESTIONS = [
  "How's the weather this weekend on Puigmal?",
  "What gear do I need for a winter ascent of Mont Blanc?",
  "Plan a 3-day trek in the Pyrenees for me.",
  "Is it safe to hike the GR20 in October?",
  "Find me a moderate day hike near Chamonix.",
  "What are the conditions on the Matterhorn right now?",
  "Any thunderstorm risk on the Eiger trail tomorrow?",
];

const HOLD_MS = 4200;
const STREAM_MS_PER_WORD = 8;

const THINKING_PHRASES = ["Thinking", "Checking", "Reading"];

/* ------------------------------------------------------------------ */
/*  StreamingText                                                      */
/* ------------------------------------------------------------------ */
function StreamingText({ text, onDone }: { text: string; onDone?: () => void }) {
  const words = useMemo(() => text.match(/\S+\s*/g) ?? [text], [text]);
  const [visibleCount, setVisibleCount] = useState(0);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  useEffect(() => {
    const start = performance.now();
    const timer = setInterval(() => {
      const target = Math.min(words.length, Math.floor((performance.now() - start) / STREAM_MS_PER_WORD) + 1);
      setVisibleCount(target);
      if (target >= words.length) { clearInterval(timer); onDoneRef.current?.(); }
    }, 16);
    return () => clearInterval(timer);
  }, [words]);
  return <>{words.slice(0, visibleCount).join("")}</>;
}

/* ------------------------------------------------------------------ */
/*  ThinkingIndicator                                                 */
/* ------------------------------------------------------------------ */
function ThinkingIndicator() {
  const [phaseIndex, setPhaseIndex] = useState(0);
  const [dotCount, setDotCount] = useState(1);
  useEffect(() => {
    const t = setInterval(() => {
      setDotCount((p) => {
        if (p >= 3) { setPhaseIndex((i) => (i + 1) % THINKING_PHRASES.length); return 1; }
        return p + 1;
      });
    }, 500);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="lp-chat-bubble lp-chat-bubble-thinking" role="status">
      <span className="lp-chat-thinking-text">{THINKING_PHRASES[phaseIndex]}{".".repeat(dotCount)}</span>
    </div>
  );
}

/* ================================================================== */
export default function LandingChat() {
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatSending, setChatSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [streamingIndex, setStreamingIndex] = useState<number | null>(null);

  const [qIndex, setQIndex] = useState(0);
  const [morphKey, setMorphKey] = useState(0);

  const bodyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const idle = messages.length === 0 && !chatSending;

  // Cycle the shimmer placeholder.
  useEffect(() => {
    if (!idle) return;
    const t = setInterval(() => { setQIndex((i) => (i + 1) % QUESTIONS.length); setMorphKey((k) => k + 1); }, HOLD_MS);
    return () => clearInterval(t);
  }, [idle]);

  // Auto-scroll
  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
  }, [messages.length, streamingIndex]);

  const send = useCallback(async () => {
    const text = input.trim();
    if (!text || chatSending) return;
    setInput(""); setChatError(null);
    const userMsg: ChatMessage = { role: "user", content: text };
    const history = [...messages, userMsg];
    setMessages(history); setChatSending(true);
    try {
      const res = await sendLandingChatMessage(history);
      setMessages((prev) => [...prev, res.message]);
      setStreamingIndex(history.length);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    } finally {
      setChatSending(false);
    }
  }, [input, chatSending, messages]);

  const onKeyDown = useCallback((e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
  }, [send]);

  return (
    <div className="lp-chat-shell">
      <header className="chat-panel-header">
        <LogoMark />
        <span className="chat-panel-title">Sonae</span>
      </header>

      <div className={`chat-panel-body${idle ? " idle" : ""}`} ref={bodyRef}>
        {idle ? (
          <div className="lp-chat-empty" />
        ) : null}

        {messages.map((msg, i) => (
          <div key={i} className={`lp-chat-turn ${msg.role === "user" ? "lp-chat-turn-user" : "lp-chat-turn-assistant"}`}>
            <div className={`lp-chat-bubble ${msg.role}`}>
              {i === streamingIndex ? <StreamingText text={msg.content} onDone={() => setStreamingIndex(null)} /> : msg.content}
            </div>
          </div>
        ))}

        {chatSending && <ThinkingIndicator />}

        {chatError && !chatSending && (
          <div className="lp-chat-error">
            <p>{chatError}</p>
            <button type="button" onClick={send}>Retry</button>
          </div>
        )}
      </div>

      <div className="chat-panel-composer">
        <div className="lp-chat-composer-input">
          <textarea
            ref={inputRef}
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={idle ? undefined : "Ask a follow-up…"}
          />
          {idle && input === "" && (
            <div className="lp-chat-placeholder-overlay" aria-hidden="true">
              <span className="lp-chat-question" key={morphKey}>{QUESTIONS[qIndex]}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
