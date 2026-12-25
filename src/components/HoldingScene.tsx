/** Committee opening composition, drawn at 1280 x 720 and scaled as one piece. Never reflows. */
export function HoldingScene({
  scene,
  session = null,
  line = "",
  as: Title = "h1",
}: {
  scene: { conference: string; name: string; abbreviation: string; agendas: { code: string; title: string }[] } | null;
  session?: number | null;
  line?: string;
  as?: "h1" | "p";
}) {
  return (
    <div className="holding">
      <div className="holding-top">
        <span>{scene?.conference ?? "CISMUN XIII"}</span>
        <span>
          {scene?.abbreviation ?? "DISEC"}
          {session !== null && ` · Session ${session}`}
        </span>
      </div>
      <Title className="holding-title">{scene?.name ?? "Disarmament and International Security Committee"}</Title>
      {line && <p className="holding-line">{line}</p>}
      <ul className="holding-agendas">
        {scene?.agendas.map((a) => (
          <li key={a.code}>
            <b>Agenda {a.code}</b>
            <span>{a.title}</span>
          </li>
        ))}
      </ul>
      <div className="holding-cards" aria-hidden="true">
        {Array.from({ length: 14 }, (_, i) => (
          <i key={i} />
        ))}
      </div>
    </div>
  );
}
