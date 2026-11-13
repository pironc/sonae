import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import LogoMark from "./LogoMark";
import { useInView } from "./useInView";

// Landing "Ask Sonae" demo: a scripted, self-playing conversation (`chat.demo`
// in each locale). No input, no API call — it types the question, "sends" it,
// thinks, streams the answer, holds, fades, and moves to the next one. The
// checklist on the left ticks off what Sonae looks at for each question.

const START_MS = 600;
const SEND_PAUSE_MS = 500;
const THINK_MS = 1600;
const STREAM_MS_PER_WORD = 55;
const HOLD_MS = 3400;
const FADE_MS = 420; // keep in sync with .lp-chat-thread.is-fading

type Phase = "typing" | "thinking" | "answer" | "fading";
type DemoTurn = { q: string; a: string; c: string[] };

const REDUCED =
  typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Human-ish typing cadence: deterministic jitter, a beat after spaces. */
const charDelay = (q: string, i: number) => 26 + ((i * 37) % 5) * 7 + (q[i - 1] === " " ? 40 : 0);

function streamMs(a: string) {
  return REDUCED ? 0 : a.split(/\s+/).length * STREAM_MS_PER_WORD;
}

/** Word-by-word reveal; each word fades/unblurs in via CSS. setInterval, not
 *  rAF — rAF freezes in hidden tabs. */
function StreamingText({ text }: { text: string }) {
  const words = useMemo(() => text.match(/\S+\s*/g) ?? [text], [text]);
  const [count, setCount] = useState(REDUCED ? words.length : 0);
  useEffect(() => {
    if (REDUCED) return;
    const start = performance.now();
    const timer = setInterval(() => {
      const n = Math.min(words.length, Math.floor((performance.now() - start) / STREAM_MS_PER_WORD) + 1);
      setCount(n);
      if (n >= words.length) clearInterval(timer);
    }, 16);
    return () => clearInterval(timer);
  }, [words]);
  return (
    <>
      {words.slice(0, count).map((w, i) => (
        <span key={i} className="lp-w">{w}</span>
      ))}
    </>
  );
}

/** Shimmering status line; phrases cross-fade instead of counting dots. */
function ThinkingIndicator({ phrases }: { phrases: string[] }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((n) => (n + 1) % phrases.length), 900);
    return () => clearInterval(t);
  }, [phrases.length]);
  return (
    <div className="lp-chat-bubble lp-chat-bubble-thinking">
      <span key={i} className="lp-chat-thinking-text">{phrases[i]}</span>
    </div>
  );
}

function CheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3.5 8.5l3 3 6-7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function LandingChat({ children }: { children?: ReactNode }) {
  const { t } = useTranslation();
  const raw = t("chat.demo", { returnObjects: true });
  const script: DemoTurn[] = Array.isArray(raw) ? (raw as DemoTurn[]) : [];
  const think = useMemo(
    () => [t("chat.thinking.reading"), t("chat.thinking.checking"), t("chat.thinking.weighing")],
    [t],
  );

  const { ref, inView } = useInView<HTMLDivElement>();
  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState<Phase>("typing");
  const [typed, setTyped] = useState("");
  const [checks, setChecks] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);

  const turn = script[idx % Math.max(script.length, 1)];
  const q = turn?.q ?? "";
  const a = turn?.a ?? "";

  // One timeline per question; restarts cleanly on language change (q/a change).
  useEffect(() => {
    if (!inView || !q) return;
    const timers: number[] = [];
    let at = START_MS;
    const later = (ms: number, fn: () => void) => { at += ms; timers.push(window.setTimeout(fn, at)); };

    setPhase("typing");
    setTyped("");
    setChecks(0);
    if (REDUCED) later(0, () => setTyped(q));
    else for (let n = 1; n <= q.length; n++) later(charDelay(q, n), () => setTyped(q.slice(0, n)));
    later(SEND_PAUSE_MS, () => { setTyped(""); setPhase("thinking"); });
    // The three checks tick while Sonae "thinks".
    later(THINK_MS * 0.2, () => setChecks(1));
    later(THINK_MS * 0.35, () => setChecks(2));
    later(THINK_MS * 0.3, () => setChecks(3));
    later(THINK_MS * 0.15, () => setPhase("answer"));
    later(streamMs(a) + HOLD_MS, () => setPhase("fading"));
    later(FADE_MS, () => setIdx((i) => (i + 1) % script.length));
    return () => timers.forEach(clearTimeout);
  }, [inView, q, a, script.length]);

  // Glide the newest line into view while the answer streams.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el || phase !== "answer") return;
    const timer = setInterval(() => {
      if (el.scrollHeight > el.clientHeight) el.scrollTo({ top: el.scrollHeight, behavior: REDUCED ? "auto" : "smooth" });
    }, 200);
    return () => clearInterval(timer);
  }, [phase]);

  const sent = phase !== "typing";

  return (
    <div className="lp-ask" ref={ref}>
      <div className="lp-ask-copy">
        {children}

        {turn && (
          <div className="lp-ask-checks">
            <p className="lp-ask-label">{t("chat.checksLabel")}</p>
            <ul key={idx} className={phase === "fading" ? "is-fading" : undefined}>
              {turn.c.map((c, i) => (
                <li key={c} className={i < checks ? "is-done" : undefined}>
                  <span className="lp-ask-check"><CheckIcon /></span>
                  {c}
                </li>
              ))}
            </ul>
          </div>
        )}

      </div>

      {/* Decorative: a replay, not a real input. */}
      <div className="lp-chat-shell" aria-hidden="true">
        <header className="chat-panel-header">
          <LogoMark />
          <span className="chat-panel-title">{t("chat.assistant")}</span>
        </header>

        <div className="chat-panel-body" ref={bodyRef}>
          <div className="lp-chat-turn lp-chat-turn-assistant">
            <div className="lp-chat-bubble assistant">{t("chat.greeting")}</div>
          </div>

          {turn && (
            <div key={idx} className={`lp-chat-thread${phase === "fading" ? " is-fading" : ""}`}>
              {sent && (
                <div className="lp-chat-turn lp-chat-turn-user">
                  <div className="lp-chat-bubble user">{turn.q}</div>
                </div>
              )}
              {phase === "thinking" && <ThinkingIndicator phrases={think} />}
              {(phase === "answer" || phase === "fading") && (
                <div className="lp-chat-turn lp-chat-turn-assistant">
                  <div className="lp-chat-bubble assistant">
                    <StreamingText text={turn.a} />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="chat-panel-composer">
          <div className={`lp-chat-fake-input${typed ? "" : " is-empty"}`}>
            {typed || t("chat.placeholder.compose")}
            {phase === "typing" && typed && <span className="lp-chat-caret" />}
          </div>
        </div>
      </div>
    </div>
  );
}
