/** Who is told what about one object. Anything short of full sends only what is written here. */
import { CONFIDENCE, VERIFICATION, type Disclosure } from "@/lib/crisis/types";
import { Button, Field } from "../../ui";

const AUDIENCES = { public: "Public and projector", all: "All delegations", selected: "Selected delegations", all_except: "All delegations except", owner: "Owning delegation" } as const;
const LEVELS = { full: "Full", approximate: "Approximate", redacted: "Redacted", headline: "Headline only" } as const;

/** Conference time, as this device shows it. */
const toInput = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

export function Rules({
  rules,
  delegations,
  own,
  report,
  drawing,
  onDraw,
  onChange,
}: {
  rules: Disclosure[];
  delegations: { id: number; name: string }[];
  /** A national record, which its delegation sees without any rule. */
  own: boolean;
  /** An intelligence report, whose redacted variants may state facts about it. */
  report?: boolean;
  /** The rule whose stand-in shape is being drawn. */
  drawing: number | null;
  /** Absent where there is no map to draw on. */
  onDraw?: (rule: number | null) => void;
  onChange: (rules: Disclosure[]) => void;
}) {
  const set = (i: number, rule: Disclosure) => onChange(rules.map((r, j) => (i === j ? rule : r)));
  return (
    <fieldset className="editor-rules">
      <legend>Disclosure</legend>
      {!rules.length && <p className="muted m-0">{own ? "Seen by its own delegation and the Board only." : "No rule: the Board only."}</p>}
      {rules.map((rule, i) => {
        const id = `rule-${i}`;
        const named = rule.audience === "selected" || rule.audience === "all_except";
        const partial = rule.level !== "full" && rule.level !== "withheld";
        const shown = rule.shown ?? { title: "" };
        return (
          <div key={i} className="editor-rule" role="group" aria-label={`Rule ${i + 1}`}>
            <div className="field">
              <label htmlFor={`${id}-to`}>Audience</label>
              <select
                id={`${id}-to`}
                value={rule.audience}
                onChange={(e) => {
                  const audience = e.target.value as Disclosure["audience"];
                  if (audience === "owner") return set(i, { audience, delegations: [], level: "withheld" });
                  const keeps = audience === "selected" || audience === "all_except";
                  set(i, { ...rule, audience, delegations: keeps ? rule.delegations : [], level: rule.level === "withheld" ? "full" : rule.level });
                }}
              >
                {Object.entries(AUDIENCES).map(([value, label]) =>
                  value === "owner" && !own ? null : (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ),
                )}
              </select>
            </div>
            {rule.audience === "owner" ? (
              <p className="m-0">Withheld from its own delegation.</p>
            ) : (
              <>
                {named && (
                  <details open={!rule.delegations.length}>
                    <summary>{rule.delegations.length} delegations named</summary>
                    <div className="editor-checks">
                      {delegations.map((d) => (
                        <label key={d.id} className="check">
                          <input type="checkbox" checked={rule.delegations.includes(d.id)} onChange={(e) => set(i, { ...rule, delegations: e.target.checked ? [...rule.delegations, d.id] : rule.delegations.filter((x) => x !== d.id) })} /> {d.name}
                        </label>
                      ))}
                    </div>
                  </details>
                )}
                <div className="field">
                  <label htmlFor={`${id}-level`}>Detail</label>
                  <select id={`${id}-level`} value={rule.level} onChange={(e) => set(i, { ...rule, level: e.target.value as Disclosure["level"] })}>
                    {Object.entries(LEVELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <Field
                  id={`${id}-at`}
                  label="Release at (blank: on publication)"
                  type="datetime-local"
                  value={rule.releaseAt === undefined ? "" : toInput(rule.releaseAt)}
                  onChange={(e) => set(i, { ...rule, releaseAt: e.target.value ? new Date(e.target.value).getTime() : undefined })}
                />
                {partial && (
                  <>
                    <Field id={`${id}-title`} label="Shown title" value={shown.title} onChange={(e) => set(i, { ...rule, shown: { ...shown, title: e.target.value } })} />
                    {rule.level !== "headline" && (
                      <>
                        <div className="field">
                          <label htmlFor={`${id}-text`}>Shown text</label>
                          <textarea id={`${id}-text`} rows={3} value={shown.text ?? ""} onChange={(e) => set(i, { ...rule, shown: { ...shown, text: e.target.value || undefined } })} />
                        </div>
                        {report && <ReportFacts id={id} value={shown.report} onChange={(facts) => set(i, { ...rule, shown: { ...shown, report: facts } })} />}
                        {onDraw && (
                        <div className="row">
                          <Button variant="quiet" aria-pressed={drawing === i} onClick={() => onDraw(drawing === i ? null : i)}>
                            {drawing === i ? "Finish the shown shape" : shown.geometry ? "Redraw the shown shape" : "Draw a shown shape"}
                          </Button>
                          {shown.geometry && (
                            <Button variant="quiet" onClick={() => set(i, { ...rule, shown: { ...shown, geometry: undefined } })}>
                              Remove shape
                            </Button>
                          )}
                        </div>
                        )}
                      </>
                    )}
                  </>
                )}
              </>
            )}
            <Button
              variant="quiet"
              onClick={() => {
                onDraw?.(null);
                onChange(rules.filter((_, j) => j !== i));
              }}
            >
              Remove rule
            </Button>
          </div>
        );
      })}
      <Button variant="quiet" onClick={() => onChange([...rules, { audience: "public", delegations: [], level: "full" }])}>
        Add a rule
      </Button>
    </fieldset>
  );
}

type Facts = NonNullable<Disclosure["shown"]>["report"];

/** Written by the Board for this audience. Nothing is taken from the report itself. */
function ReportFacts({ id, value, onChange }: { id: string; value: Facts; onChange: (facts: Facts) => void }) {
  const set = (patch: NonNullable<Facts>) => {
    const next = Object.fromEntries(Object.entries({ ...value, ...patch }).filter(([, v]) => v !== undefined));
    onChange(Object.keys(next).length ? next : undefined);
  };
  const choice = (key: "confidence" | "verification", label: string, options: readonly string[]) => (
    <div className="field">
      <label htmlFor={`${id}-${key}`}>{label}</label>
      <select id={`${id}-${key}`} value={value?.[key] ?? ""} onChange={(e) => set({ [key]: e.target.value || undefined })}>
        <option value="">Not stated</option>
        {options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    </div>
  );
  return (
    <>
      <Field id={`${id}-source`} label="Shown source (blank: not stated)" value={value?.source ?? ""} onChange={(e) => set({ source: e.target.value || undefined })} />
      <Field
        id={`${id}-reported`}
        label="Shown report time (simulation, UTC)"
        type="datetime-local"
        value={value?.reportedAt === undefined ? "" : new Date(value.reportedAt).toISOString().slice(0, 16)}
        onChange={(e) => set({ reportedAt: e.target.value ? Date.parse(`${e.target.value}Z`) : undefined })}
      />
      {choice("confidence", "Shown confidence", CONFIDENCE)}
      {choice("verification", "Shown verification", VERIFICATION)}
    </>
  );
}

/** A headline carries a title only, and a full disclosure carries the record itself. */
export const tidy = (rules: Disclosure[]): Disclosure[] =>
  rules.map((r) => (r.level === "full" || r.level === "withheld" ? { ...r, shown: undefined } : r.level === "headline" ? { ...r, shown: { title: r.shown?.title ?? "" } } : r));
