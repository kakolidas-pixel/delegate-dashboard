import { Placard } from "../Placard";

/** The top of every delegate screen: whose it is, and which side of the work. */
export function DelegateHeader({ name, fullName, side, crisis }: { name: string; fullName?: string; side: "committee" | "crisis"; crisis: boolean }) {
  return (
    <header className="portal-head">
      <Placard name={name} fullName={fullName ?? name} width="160px" said="signed in" />
      {crisis && (
        <nav className="mode" aria-label="Side of the work">
          <a href="/delegate" aria-current={side === "committee" ? "true" : undefined}>
            Committee
          </a>
          <a href="/delegate/crisis" aria-current={side === "crisis" ? "true" : undefined} aria-label="Crisis: National War Cabinet">
            Crisis
          </a>
        </nav>
      )}
    </header>
  );
}
