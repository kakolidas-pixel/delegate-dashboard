import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Delegate Portal" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#e4e1da" };

/** One task per screen, and nothing of the Board's layout. */
export default function DelegateLayout({ children }: { children: ReactNode }) {
  return (
    <div data-theme="paper" className="delegate">
      <main className="gate">{children}</main>
    </div>
  );
}
