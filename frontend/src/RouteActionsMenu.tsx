import { forwardRef, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import {
  IconDownload,
  IconDuplicate,
  IconLink,
  IconRename,
  IconTrash,
  IconVisibility,
} from "./menuIcons";

type Props = {
  /** Owner-only items (rename, duplicate, visibility, delete). */
  isOwner: boolean;
  /** Shows "Copied" on the Copy link item. */
  copied: boolean;
  canDuplicate?: boolean;
  className?: string;
  style?: CSSProperties;
  onRename: () => void;
  onDuplicate: () => void;
  onCopyLink: () => void;
  onVisibility: () => void;
  onExport: () => void;
  onDelete: () => void;
};

/** The route "more actions" menu, shared by the route page and My Routes cards. */
const RouteActionsMenu = forwardRef<HTMLDivElement, Props>(function RouteActionsMenu(
  { isOwner, copied, canDuplicate = true, className, style, ...on },
  ref,
) {
  const { t } = useTranslation();
  return (
    <div
      ref={ref}
      className={["route-detail-dropdown", className].filter(Boolean).join(" ")}
      style={style}
      role="menu"
    >
      {isOwner ? (
        <button type="button" role="menuitem" onClick={on.onRename}>
          <IconRename />
          {t("routes.menu.rename")}
        </button>
      ) : null}
      {isOwner ? (
        <button type="button" role="menuitem" disabled={!canDuplicate} onClick={on.onDuplicate}>
          <IconDuplicate />
          {t("common.duplicate")}
        </button>
      ) : null}
      <button type="button" role="menuitem" onClick={on.onCopyLink}>
        <IconLink />
        {copied ? t("common.copied") : t("routes.menu.copyLink")}
      </button>
      {isOwner ? (
        <button type="button" role="menuitem" onClick={on.onVisibility}>
          <IconVisibility />
          {t("routes.menu.visibility")}
        </button>
      ) : null}
      <button type="button" role="menuitem" onClick={on.onExport}>
        <IconDownload />
        {t("routes.export.gpx")}
      </button>
      {isOwner ? (
        <button type="button" role="menuitem" className="is-danger" onClick={on.onDelete}>
          <IconTrash />
          {t("common.delete")}
        </button>
      ) : null}
    </div>
  );
});

export default RouteActionsMenu;
