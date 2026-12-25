"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { PRIMARY, SECONDARY } from "@/lib/sections";

/** The one header of the Board: which side of the work, then the sections of that side. */
export function OrderBar({ waiting }: { waiting: number }) {
  const path = usePathname();
  const crisis = path.startsWith("/crisis");
  const sections = crisis
    ? SECONDARY.filter((s) => s.href === "/settings")
    : [...PRIMARY, ...SECONDARY.filter((s) => s.href !== "/crisis")];
  return (
    <div className="order">
      <span className="name">The Secretariat</span>
      <div className="mode" role="group" aria-label="Side of the work">
        <Link href="/chamber" aria-current={crisis || path === "/settings" ? undefined : "true"}>
          Committee
          {crisis && waiting > 0 && <span className="count">{waiting}</span>}
        </Link>
        <Link href="/crisis" aria-current={crisis ? "true" : undefined}>
          Crisis
        </Link>
      </div>
      <nav aria-label="Sections">
        {sections.map((s) => (
          <Link key={s.href} href={s.href} title={s.label} aria-current={path.startsWith(s.href) ? "page" : undefined}>
            {s.nav}
          </Link>
        ))}
      </nav>
    </div>
  );
}
