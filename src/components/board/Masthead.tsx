const STATUS = { not_opened: "Not opened", open: "In session", suspended: "Suspended", adjourned: "Adjourned" } as const;

/** The status strip: what is true of the committee right now. It wraps and never scrolls. */
export function Masthead({
  conference,
  abbreviation,
  agenda,
  sessionNumber,
  status,
  attendance,
  waiting,
  isDemo,
}: {
  conference: string;
  abbreviation: string;
  agenda: { code: string; title: string } | null;
  sessionNumber: number | null;
  status: keyof typeof STATUS;
  attendance: { votingPresent: number; registered: number; quorum: boolean };
  waiting: number;
  isDemo: boolean;
}) {
  return (
    <dl className="strip">
      <div>
        <dt className="sr-only">Committee</dt>
        <dd>
          {conference} {abbreviation}
        </dd>
      </div>
      <div className="strip-agenda">
        <dt>Agenda {agenda?.code ?? ""}</dt>
        <dd title={agenda?.title}>{agenda?.title ?? "None selected"}</dd>
      </div>
      <div>
        <dt>Session {sessionNumber ?? ""}</dt>
        <dd>{STATUS[status]}</dd>
      </div>
      <div data-live={(status === "open" && !attendance.quorum) || undefined}>
        <dt>Present</dt>
        <dd>
          {attendance.votingPresent}/{attendance.registered}, {attendance.quorum ? "quorum" : "no quorum"}
        </dd>
      </div>
      {waiting > 0 && (
        <div data-live>
          <dt>Waiting on you</dt>
          <dd>{waiting}</dd>
        </div>
      )}
      {isDemo && (
        <div>
          <dt className="sr-only">Data</dt>
          <dd>Demonstration data</dd>
        </div>
      )}
    </dl>
  );
}
