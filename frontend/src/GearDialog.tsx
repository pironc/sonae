import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";
import { AuthError, createGear, deleteGear, updateGear } from "./api";
import AuthField, { submitFormOnEnter } from "./AuthField";
import { Dropdown } from "./controls";
import FormErrorBanner, { useFormErrorBanner } from "./FormErrorBanner";
import Spinner from "./Spinner";
import WipeCopy from "./WipeCopy";
import useConfirmEnter from "./useConfirmEnter";
import {
  GEAR_CATEGORIES,
  type GearCategory,
  type GearItem,
  type WeatherProtection,
} from "./types";

/** Which optional specs each category asks for — keeps the form short. */
const WARMTH_CATEGORIES: GearCategory[] = [
  "sleeping_bag",
  "sleeping_pad",
  "insulation",
  "shell",
  "base_layer",
  "legwear",
  "footwear",
];
const PROTECTION_CATEGORIES: GearCategory[] = ["shelter", "shell", "legwear", "footwear"];

type Unset = "unset";
const WARMTH_VALUES = ["unset", "1", "2", "3", "4", "5"] as const;
const PROTECTION_VALUES = ["unset", "none", "resistant", "waterproof"] as const;

/** "" → null; otherwise a finite number within [min, max], or NaN when invalid. */
function parseOptionalNumber(raw: string, min: number, max: number): number | null {
  const text = raw.trim().replace(",", ".");
  if (!text) return null;
  const value = Number(text);
  return Number.isFinite(value) && value >= min && value <= max ? value : Number.NaN;
}

/** Add / edit one gear item. Same shell and rules as EmailDialog: owns its
 *  field / busy / error state, validates everything in one pass, banner above
 *  the fields, closes on success. Only the name is required. */
export default function GearDialog({
  open,
  item,
  onClose,
  onSaved,
  onDeleted,
}: {
  open: boolean;
  /** The item to edit, or null to add a new one. */
  item: GearItem | null;
  onClose: () => void;
  onSaved: (item: GearItem) => void;
  onDeleted: (id: string) => void;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const errorId = useId();
  const firstFieldRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const enter = useConfirmEnter(open);

  const [name, setName] = useState("");
  const [brand, setBrand] = useState("");
  const [category, setCategory] = useState<GearCategory>("other");
  const [weight, setWeight] = useState("");
  const [warmth, setWarmth] = useState<(typeof WARMTH_VALUES)[number]>("unset");
  const [comfort, setComfort] = useState("");
  const [protection, setProtection] = useState<WeatherProtection | Unset>("unset");
  const [notes, setNotes] = useState("");
  const [invalid, setInvalid] = useState({ name: false, weight: false, comfort: false });
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const inFlightRef = useRef(false);
  const { error, errorGen, showError, resetError } = useFormErrorBanner();

  useEffect(() => {
    if (!open) return;
    setName(item?.name ?? "");
    setBrand(item?.brand ?? "");
    setCategory(item?.category ?? "other");
    setWeight(item?.weight_g != null ? String(item.weight_g) : "");
    setWarmth(item?.warmth != null ? (String(item.warmth) as (typeof WARMTH_VALUES)[number]) : "unset");
    setComfort(item?.comfort_temp_c != null ? String(item.comfort_temp_c) : "");
    setProtection(item?.weather_protection ?? "unset");
    setNotes(item?.notes ?? "");
    setInvalid({ name: false, weight: false, comfort: false });
    setBusy(null);
    inFlightRef.current = false;
    resetError();
    firstFieldRef.current?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onCloseRef.current();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, item, resetError]);

  if (!open) return null;

  const showWarmth = WARMTH_CATEGORIES.includes(category);
  const showComfort = category === "sleeping_bag";
  const showProtection = PROTECTION_CATEGORIES.includes(category);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy || inFlightRef.current) return;

    const weightValue = parseOptionalNumber(weight, 0, 50000);
    const comfortValue = showComfort ? parseOptionalNumber(comfort, -60, 30) : null;
    const nameBad = !name.trim();
    const weightBad = Number.isNaN(weightValue);
    const comfortBad = Number.isNaN(comfortValue);
    if (nameBad || weightBad || comfortBad) {
      setInvalid({ name: nameBad, weight: weightBad, comfort: comfortBad });
      showError(nameBad ? t("gear.errors.nameRequired") : t("gear.errors.number"));
      return;
    }

    const payload = {
      name: name.trim(),
      category,
      brand: brand.trim() || null,
      weight_g: weightValue === null ? null : Math.round(weightValue),
      // Hidden specs are cleared so a category change can't leave stale values.
      warmth: showWarmth && warmth !== "unset" ? Number(warmth) : null,
      comfort_temp_c: comfortValue,
      weather_protection: showProtection && protection !== "unset" ? protection : null,
      notes: notes.trim() || null,
    };

    const showLoading = error === null;
    inFlightRef.current = true;
    if (showLoading) setBusy("save");
    try {
      onSaved(item ? await updateGear(item.id, payload) : await createGear(payload));
      onClose();
    } catch (err) {
      const code = err instanceof AuthError ? err.code : "unknown";
      showError(code === "gear_limit" ? t("gear.errors.limit") : t("gear.errors.save"));
      console.error(err);
    } finally {
      inFlightRef.current = false;
      if (showLoading) setBusy(null);
    }
  }

  async function onDelete() {
    if (!item || busy || inFlightRef.current) return;
    inFlightRef.current = true;
    setBusy("delete");
    try {
      await deleteGear(item.id);
      onDeleted(item.id);
      onClose();
    } catch (err) {
      showError(t("gear.errors.save"));
      console.error(err);
    } finally {
      inFlightRef.current = false;
      setBusy(null);
    }
  }

  const submitLabel = busy === "save" ? t("gear.dialog.saving") : t("common.save");

  return createPortal(
    <div className="confirm-root" role="presentation">
      <button
        type="button"
        className="confirm-backdrop"
        aria-label={t("aria.dismiss")}
        onClick={() => {
          if (!busy) onClose();
        }}
      />
      <form
        className={`${enter.dialogClassName} gear-dialog`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onSubmit={onSubmit}
        onKeyDown={(e) => submitFormOnEnter(e, busy !== null)}
        noValidate
      >
        <h2 id={titleId} className="confirm-title">
          {item ? t("gear.dialog.editTitle") : t("gear.dialog.addTitle")}
        </h2>
        <FormErrorBanner error={error} errorGen={errorGen} id={errorId} />
        <AuthField
          ref={firstFieldRef}
          label={t("gear.dialog.name")}
          type="text"
          maxLength={120}
          invalid={invalid.name}
          errorId={errorId}
          value={name}
          onChange={(e) => {
            const v = e.target.value;
            setName(v);
            if (invalid.name && v.trim()) setInvalid((prev) => ({ ...prev, name: false }));
          }}
          required
        />
        <div className="gear-dialog-grid">
          <div className="gear-field">
            <span className="gear-field-label">{t("gear.dialog.category")}</span>
            <Dropdown
              options={GEAR_CATEGORIES.map((value) => ({
                value,
                label: t(`gear.category.${value}`),
                icon: null,
              }))}
              value={category}
              onChange={setCategory}
            />
          </div>
          <AuthField
            optional
            label={t("gear.dialog.brand")}
            type="text"
            maxLength={80}
            value={brand}
            onChange={(e) => setBrand(e.target.value)}
          />
          <AuthField
            optional
            label={t("gear.dialog.weight")}
            type="text"
            inputMode="numeric"
            invalid={invalid.weight}
            errorId={errorId}
            value={weight}
            onChange={(e) => {
              const v = e.target.value;
              setWeight(v);
              if (invalid.weight && !Number.isNaN(parseOptionalNumber(v, 0, 50000))) {
                setInvalid((prev) => ({ ...prev, weight: false }));
              }
            }}
          />
          {showWarmth ? (
            <div className="gear-field">
              <span className="gear-field-label">{t("gear.dialog.warmth")}</span>
              <Dropdown
                options={WARMTH_VALUES.map((value) => ({
                  value,
                  label: t(`gear.warmth.${value}`),
                  icon: null,
                }))}
                value={warmth}
                onChange={setWarmth}
              />
            </div>
          ) : null}
          {showComfort ? (
            <AuthField
              optional
              label={t("gear.dialog.comfort")}
              type="text"
              inputMode="decimal"
              invalid={invalid.comfort}
              errorId={errorId}
              value={comfort}
              onChange={(e) => {
                const v = e.target.value;
                setComfort(v);
                if (invalid.comfort && !Number.isNaN(parseOptionalNumber(v, -60, 30))) {
                  setInvalid((prev) => ({ ...prev, comfort: false }));
                }
              }}
            />
          ) : null}
          {showProtection ? (
            <div className="gear-field">
              <span className="gear-field-label">{t("gear.dialog.protection")}</span>
              <Dropdown
                options={PROTECTION_VALUES.map((value) => ({
                  value,
                  label: t(`gear.protection.${value}`),
                  icon: null,
                }))}
                value={protection}
                onChange={setProtection}
              />
            </div>
          ) : null}
        </div>
        <AuthField
          optional
          label={t("gear.dialog.notes")}
          type="text"
          maxLength={500}
          placeholder={t("gear.dialog.notesPlaceholder")}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
        <div className="confirm-actions account-modal-actions gear-dialog-actions">
          {item ? (
            <button
              type="button"
              className="gear-delete-btn"
              onClick={onDelete}
              disabled={busy !== null}
            >
              {busy === "delete" ? t("gear.dialog.deleting") : t("common.delete")}
            </button>
          ) : null}
          <button
            type="button"
            className="confirm-btn confirm-btn-cancel"
            onClick={onClose}
            disabled={busy !== null}
          >
            {t("common.cancel")}
          </button>
          <button type="submit" className="confirm-btn account-modal-save" disabled={busy !== null}>
            {busy === "save" ? <Spinner /> : null}
            <WipeCopy morphKey={submitLabel} animateInitial={false} as="span">
              {submitLabel}
            </WipeCopy>
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
