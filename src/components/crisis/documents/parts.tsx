/** Reading a document and its record, the same for a delegation and the Board. */
import type { Response_, VersionView } from "@/lib/crisis/documents";
import type { Block, RichText } from "@/lib/crisis/richtext";

const time = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });
export const when = (at: number) => time.format(at);

function block(node: Block, key: number) {
  if (node.type === "paragraph" || node.type === "heading") {
    const words = (node.content ?? []).map((t, i) => {
      const marks = t.marks?.map((m) => m.type) ?? [];
      const italic = marks.includes("italic") ? <em key={i}>{t.text}</em> : t.text;
      return marks.includes("bold") ? <strong key={i}>{italic}</strong> : <span key={i}>{italic}</span>;
    });
    return node.type === "heading" ? <h4 key={key}>{words}</h4> : <p key={key}>{words}</p>;
  }
  const Tag = node.type === "orderedList" ? "ol" : "ul";
  return (
    <Tag key={key}>
      {node.content.map((item, i) => (
        <li key={i}>{item.content.map(block)}</li>
      ))}
    </Tag>
  );
}

/** Drawn element by element from the stored nodes. No markup from a delegation is ever interpreted. */
export const RichView = ({ value }: { value: RichText }) => <div className="rich">{value.content.map(block)}</div>;

export function Signatures({ version }: { version: VersionView }) {
  if (!version.sealed) return null;
  return (
    <div>
      {!version.intact && <p role="alert">The stored text does not match what was signed. Do not rely on it.</p>}
      <p className="muted m-0">
        Version {version.number}, fingerprint {version.hash.slice(0, 16)}
      </p>
      <ul className="m-0 pl-5">
        {version.signatures.map((s) => (
          <li key={s.delegationId}>
            {s.name}: signed {when(s.at)}
            {s.withdrawn && ", consent since withdrawn"}
          </li>
        ))}
        {version.parties
          .filter((p) => !version.signatures.some((s) => s.name === p))
          .map((p) => (
            <li key={p}>
              {p}: {version.declined.includes(p) ? "declined" : "not signed"}
            </li>
          ))}
      </ul>
    </div>
  );
}

export function Responses({ responses }: { responses: Response_[] }) {
  return responses.map((r) => (
    <section key={r.id} className="sheet blue" aria-label={`Response from ${r.fromName}`}>
      <div className="stock">
        <b>Response from {r.fromName}</b>
        <span>{when(r.at)}</span>
      </div>
      <p className="world-body m-0">{r.body}</p>
    </section>
  ));
}
