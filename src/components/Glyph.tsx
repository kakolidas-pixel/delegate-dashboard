const P = <path d="M3 20 5 7h14l2 13z" fill="none" stroke="currentColor" strokeWidth="2" />;

const MARKS = {
  present: P,
  paper: (
    <>
      <path d="M5 3h14v18H5z" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M8 8h8M8 12h8M8 16h5" stroke="currentColor" strokeWidth="2" />
    </>
  ),
  chit: (
    <>
      <path d="M3 5h18v14H3z" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M3 12h18" stroke="currentColor" strokeWidth="2" />
    </>
  ),
  wall: (
    <>
      <path d="M2 4h20v13H2z" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M8 21h8" stroke="currentColor" strokeWidth="2" />
    </>
  ),
  record: (
    <>
      <path d="M4 6h16M4 12h16M4 18h9" stroke="currentColor" strokeWidth="2" />
      <path d="M17 18h3" stroke="currentColor" strokeWidth="4" />
    </>
  ),
  cord: (
    <>
      <path d="M4 5v6c0 7 16-5 16 3v5" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M1 5h6M17 19h6" stroke="currentColor" strokeWidth="3" />
    </>
  ),
} as const;

export type GlyphName = keyof typeof MARKS;

/** Always placed beside a word. */
export function Glyph({ name, size = 24 }: { name: GlyphName; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" className="inline-block flex-none align-middle">
      {MARKS[name]}
    </svg>
  );
}
