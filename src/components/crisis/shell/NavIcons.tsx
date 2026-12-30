/** Minimal monochrome line icons for the Crisis Directorate sidebar, unit picker, and resource catalog. */
import type { SVGProps } from "react";

type Props = SVGProps<SVGSVGElement>;

function Icon({ children, size = 18, ...props }: Props & { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

export function WorkspaceIcon({ slug, ...props }: { slug: string } & Props) {
  switch (slug) {
    case "":
      return (
        <Icon {...props}>
          <rect x="3" y="3" width="7" height="7" rx="1" />
          <rect x="14" y="3" width="7" height="7" rx="1" />
          <rect x="3" y="14" width="7" height="7" rx="1" />
          <rect x="14" y="14" width="7" height="7" rx="1" />
        </Icon>
      );
    case "world":
      return (
        <Icon {...props}>
          <path d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20Z" />
          <path d="M9 4v13.5M15 6.5V20" />
        </Icon>
      );
    case "submissions":
      return (
        <Icon {...props}>
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
          <path d="M14 2v6h6M8 13h8M8 17h5" />
        </Icon>
      );
    case "adjudication":
      return (
        <Icon {...props}>
          <path d="m14 5 5 5M4 20l4-4M10 9l-5 5 5 5 5-5Z" />
          <path d="m13 6 5-5 1 1-5 5" />
        </Icon>
      );
    case "diplomacy":
      return (
        <Icon {...props}>
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z" />
        </Icon>
      );
    case "publications":
      return (
        <Icon {...props}>
          <path d="M4 4h16v16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" />
          <path d="M8 8h8M8 12h8M8 16h4" />
        </Icon>
      );
    case "events":
      return (
        <Icon {...props}>
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <path d="M16 3v4M8 3v4M3 10h18" />
        </Icon>
      );
    case "nations":
      return (
        <Icon {...props}>
          <circle cx="12" cy="8" r="4" />
          <path d="M4 20a8 8 0 0 1 16 0" />
        </Icon>
      );
    case "governance":
      return (
        <Icon {...props}>
          <path d="M3 21h18M4 10h16M12 3 3 8h18Z" />
          <path d="M6 10v11M10 10v11M14 10v11M18 10v11" />
        </Icon>
      );
    case "intelligence":
      return (
        <Icon {...props}>
          <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z" />
          <circle cx="12" cy="12" r="3" />
        </Icon>
      );
    case "systems":
      return (
        <Icon {...props}>
          <circle cx="12" cy="12" r="3" />
          <path d="M12 2a10 10 0 0 1 0 20M12 2a10 10 0 0 0 0 20M2 12h20" />
        </Icon>
      );
    case "broadcast":
      return (
        <Icon {...props}>
          <rect x="2" y="4" width="20" height="14" rx="2" />
          <path d="M8 21h8M12 18v3" />
        </Icon>
      );
    case "archive":
      return (
        <Icon {...props}>
          <path d="M12 2 3 7v10l9 5 9-5V7Z" />
          <path d="M12 22V12M3 7l9 5 9-5" />
        </Icon>
      );
    case "scenarios":
      return (
        <Icon {...props}>
          <path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />
        </Icon>
      );
    case "administration":
    default:
      return (
        <Icon {...props}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
        </Icon>
      );
  }
}

export function UnitIcon({ kind, ...props }: { kind: string } & Props) {
  switch (kind) {
    case "army":
      return (
        <Icon size={20} {...props}>
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
        </Icon>
      );
    case "navy":
      return (
        <Icon size={20} {...props}>
          <path d="M3 16c1.5 1 3 1 4.5 0s3-1 4.5 0 3 1 4.5 0 3-1 4.5 0" />
          <path d="M4 13 6 7h12l2 6M9 7V4h6v3" />
        </Icon>
      );
    case "air":
      return (
        <Icon size={20} {...props}>
          <path d="m17.8 19.2-1.8-8L21 6l-2-2-5.2 5-8-1.8L4 9l5.5 3.5L7 15H4l-1 1 3 2 2 3 1-1v-3l2.5-2.5L15 20Z" />
        </Icon>
      );
    case "missiles":
      return (
        <Icon size={20} {...props}>
          <path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09Z" />
          <path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2Z" />
        </Icon>
      );
    case "base":
      return (
        <Icon size={20} {...props}>
          <path d="M3 21h18M4 10h16M12 3 3 8h18Z" />
          <path d="M7 10v11M12 10v11M17 10v11" />
        </Icon>
      );
    case "spy":
      return (
        <Icon size={20} {...props}>
          <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z" />
          <circle cx="12" cy="12" r="3" />
        </Icon>
      );
    case "submarine":
      return (
        <Icon size={20} {...props}>
          <path d="M2 9c2-1.5 4-1.5 6 0s4 1.5 6 0 4-1.5 6 0" />
          <path d="M2 14c2-1.5 4-1.5 6 0s4 1.5 6 0 4-1.5 6 0" />
          <path d="M2 19c2-1.5 4-1.5 6 0s4 1.5 6 0 4-1.5 6 0" />
        </Icon>
      );
    case "custom":
    default:
      return (
        <Icon size={20} {...props}>
          <path d="m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01Z" />
        </Icon>
      );
  }
}

export function ResourceIcon({ category, ...props }: { category: string } & Props) {
  switch (category) {
    case "military":
      return (
        <Icon size={18} {...props}>
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
        </Icon>
      );
    case "money":
      return (
        <Icon size={18} {...props}>
          <rect x="2" y="6" width="20" height="12" rx="2" />
          <circle cx="12" cy="12" r="2.5" />
        </Icon>
      );
    case "people":
      return (
        <Icon size={18} {...props}>
          <circle cx="9" cy="7" r="3" />
          <path d="M3 19a6 6 0 0 1 12 0" />
          <circle cx="17" cy="9" r="2.5" />
          <path d="M15 19a4.5 4.5 0 0 1 6-3" />
        </Icon>
      );
    case "intelligence":
      return (
        <Icon size={18} {...props}>
          <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z" />
          <circle cx="12" cy="12" r="2.5" />
        </Icon>
      );
    case "science":
      return (
        <Icon size={18} {...props}>
          <path d="M9 3h6M10 3v5l-5 9a2 2 0 0 0 1.75 3h10.5A2 2 0 0 0 19 17l-5-9V3" />
        </Icon>
      );
    case "map":
      return (
        <Icon size={18} {...props}>
          <path d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20Z" />
        </Icon>
      );
    case "shared":
      return (
        <Icon size={18} {...props}>
          <circle cx="12" cy="12" r="9" />
          <path d="M3.6 9h16.8M3.6 15h16.8M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
        </Icon>
      );
    default:
      return (
        <Icon size={18} {...props}>
          <path d="M12 2 3 7v10l9 5 9-5V7Z" />
          <path d="M12 22V12M3 7l9 5 9-5" />
        </Icon>
      );
  }
}
