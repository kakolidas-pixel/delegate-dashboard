import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Chamber Display" };

export default function DisplayLayout({ children }: { children: ReactNode }) {
  return <div data-theme="wall" className="chamber">{children}</div>;
}
