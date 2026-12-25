import qrcode from "qrcode-generator";

/** A QR code as one SVG path, with the four-module quiet zone scanners need. */
export function qrPath(value: string): { path: string; size: number } {
  const qr = qrcode(0, "M");
  qr.addData(value);
  qr.make();
  const n = qr.getModuleCount();
  let path = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) path += `M${x + 4} ${y + 4}h1v1h-1z`;
  return { path, size: n + 8 };
}

/** The configured portal address if a phone could open it, else null. */
export function validPortalUrl(value: string | undefined | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    const plain = !url.username && !url.password && !url.search && !url.hash;
    return (url.protocol === "https:" || url.protocol === "http:") && plain && url.pathname.replace(/\/$/, "") === "/delegate" ? url.href : null;
  } catch {
    return null;
  }
}
