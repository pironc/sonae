import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AuthError, listGear, parseGear } from "./api";
import FormErrorBanner, { useFormErrorBanner } from "./FormErrorBanner";
import GearDialog from "./GearDialog";
import Spinner from "./Spinner";
import { useToast } from "./ToastContext";
import WipeCopy from "./WipeCopy";
import type { GearItem } from "./types";

/** "420 g" / "1.35 kg". ponytail: metric only — add oz/lb when imperial users ask. */
function formatWeight(grams: number): string {
  return grams >= 1000 ? `${(grams / 1000).toFixed(2).replace(/\.?0+$/, "")} kg` : `${grams} g`;
}

/** Profile → Gear: the kit list used by the route gear check. Quick entry is a
 *  free-text description the backend structures with the LLM; every item stays
 *  editable afterwards (click a row). */
export default function GearPanel() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const errorId = useId();
  const [items, setItems] = useState<GearItem[] | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<{ open: boolean; item: GearItem | null }>({
    open: false,
    item: null,
  });
  const { error, errorGen, showError, resetError } = useFormErrorBanner();
  // Arriving from a route's gear card (/settings#gear): bring the panel into view.
  const panelRef = useRef<HTMLElement>(null);
  const { hash, key } = useLocation();
  useEffect(() => {
    if (hash === "#gear") panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [hash, key]);

  useEffect(() => {
    let cancelled = false;
    listGear()
      .then((list) => {
        if (!cancelled) setItems(list);
      })
      .catch((err) => {
        console.error(err);
        if (!cancelled) setItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function onQuickAdd(event: FormEvent) {
    event.preventDefault();
    const description = text.trim();
    if (busy || !description) return;
    setBusy(true);
    try {
      const added = await parseGear(description);
      setItems((prev) => [...(prev ?? []), ...added]);
      setText("");
      resetError();
      toast(t("gear.added", { count: added.length }));
    } catch (err) {
      const code = err instanceof AuthError ? err.code : "unknown";
      showError(
        code === "gear_limit"
          ? t("gear.errors.limit")
          : code === "gear_parse_empty"
            ? t("gear.errors.empty")
            : t("gear.errors.parse"),
      );
      console.error(err);
    } finally {
      setBusy(false);
    }
  }

  function meta(item: GearItem): string {
    return [
      t(`gear.category.${item.category}`),
      item.brand,
      item.weight_g != null ? formatWeight(item.weight_g) : null,
      item.comfort_temp_c != null ? t("gear.meta.comfort", { temp: item.comfort_temp_c }) : null,
      item.warmth != null ? t("gear.meta.warmth", { level: item.warmth }) : null,
      item.weather_protection && item.weather_protection !== "none"
        ? t(`gear.protection.${item.weather_protection}`)
        : null,
    ]
      .filter(Boolean)
      .join(" · ");
  }

  const totalWeight = (items ?? []).reduce((sum, item) => sum + (item.weight_g ?? 0), 0);
  const addLabel = busy ? t("gear.quickAdding") : t("gear.quickAdd");

  return (
    <section className="account-panel gear-panel" id="gear" ref={panelRef}>
      <div className="gear-panel-head">
        <h2 className="account-card-title">{t("gear.title")}</h2>
        {items && items.length > 0 ? (
          <span className="gear-panel-total">
            {t("gear.total", { count: items.length })}
            {totalWeight > 0 ? ` · ${formatWeight(totalWeight)}` : ""}
          </span>
        ) : null}
      </div>
      <p className="account-hint account-hint-tight">{t("gear.hint")}</p>

      <form className="gear-quick" onSubmit={onQuickAdd}>
        <FormErrorBanner error={error} errorGen={errorGen} id={errorId} />
        <textarea
          className="auth-textarea gear-quick-input"
          rows={2}
          maxLength={2000}
          placeholder={t("gear.quickPlaceholder")}
          aria-label={t("gear.quickLabel")}
          value={text}
          disabled={busy}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <div className="gear-quick-actions">
          <button
            type="button"
            className="account-connection-action"
            onClick={() => setDialog({ open: true, item: null })}
          >
            {t("gear.addManual")}
          </button>
          <button
            type="submit"
            className="confirm-btn account-modal-save"
            disabled={busy || !text.trim()}
          >
            {busy ? <Spinner /> : null}
            <WipeCopy morphKey={addLabel} animateInitial={false} as="span">
              {addLabel}
            </WipeCopy>
          </button>
        </div>
      </form>

      {items === null ? (
        <span className="skeleton-bone gear-skeleton" aria-hidden="true" />
      ) : items.length === 0 ? (
        <p className="gear-empty">{t("gear.empty")}</p>
      ) : (
        <ul className="gear-list">
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className="gear-row"
                onClick={() => setDialog({ open: true, item })}
              >
                <span className="gear-row-main">
                  <span className="gear-row-name">{item.name}</span>
                  <span className="gear-row-meta">{meta(item)}</span>
                </span>
                <span className="gear-row-edit">{t("common.edit")}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <GearDialog
        open={dialog.open}
        item={dialog.item}
        onClose={() => setDialog((prev) => ({ ...prev, open: false }))}
        onSaved={(saved) =>
          setItems((prev) => {
            const list = prev ?? [];
            return list.some((i) => i.id === saved.id)
              ? list.map((i) => (i.id === saved.id ? saved : i))
              : [...list, saved];
          })
        }
        onDeleted={(id) => setItems((prev) => (prev ?? []).filter((i) => i.id !== id))}
      />
    </section>
  );
}
