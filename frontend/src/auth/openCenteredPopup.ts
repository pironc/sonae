/** Open a popup centered on the *current* browser window (multi-monitor safe).
 *  `window.open` without `left`/`top` lands top-left on most browsers. */
export default function openCenteredPopup(
  url: string,
  name: string,
  width = 520,
  height = 640,
): Window | null {
  const screenLeft = window.screenLeft ?? window.screenX;
  const screenTop = window.screenTop ?? window.screenY;
  const viewportW = window.outerWidth || document.documentElement.clientWidth || screen.width;
  const viewportH = window.outerHeight || document.documentElement.clientHeight || screen.height;
  const left = Math.max(0, Math.round(screenLeft + (viewportW - width) / 2));
  const top = Math.max(0, Math.round(screenTop + (viewportH - height) / 2));
  return window.open(
    url,
    name,
    `width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,resizable=yes,scrollbars=yes`,
  );
}
