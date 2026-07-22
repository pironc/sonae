import { useLayoutEffect, useRef, type ReactNode } from "react";

/** Text that clip-path "wipes" in whenever `morphKey` changes (keyed remount).
 *  The same key never re-wipes, so identical copy set twice stays still. Shared
 *  by the auth screen and the account dialogs so every morphing line uses one
 *  clock (`--auth-wipe-ms`, defined on the card/dialog).
 *
 *  Set `animateInitial={false}` for status lines that are already known on load
 *  (password dots, Google Connected) so a reload doesn't replay the wipe —
 *  only a later morphKey change animates. */
export default function WipeCopy({
  morphKey,
  className,
  as: Tag = "div",
  animateInitial = true,
  children,
}: {
  morphKey: string | number;
  className?: string;
  as?: "h2" | "p" | "span" | "div";
  /** When false, the first paint is static; wipe only on a later key change. */
  animateInitial?: boolean;
  children: ReactNode;
}) {
  const Slot = Tag === "span" ? "span" : "div";
  const prevKeyRef = useRef<string | number | null>(null);
  const keyChanged = prevKeyRef.current !== null && prevKeyRef.current !== morphKey;
  const wipe = animateInitial || keyChanged;

  useLayoutEffect(() => {
    prevKeyRef.current = morphKey;
  }, [morphKey]);

  return (
    <Slot className={`auth-wipe-slot ${className ?? ""}`}>
      <Tag className={wipe ? "auth-wipe" : undefined} key={morphKey}>
        {children}
      </Tag>
    </Slot>
  );
}
