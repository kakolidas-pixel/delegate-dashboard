/** Shared, stateless building blocks. */
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";

export function Button({
  variant = "plain",
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "plain" | "live" | "quiet" }) {
  return <button type={type} className={`btn ${variant === "plain" ? "" : variant} ${className}`} {...props} />;
}

export function Field({
  label,
  help,
  error,
  id,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & { label: string; help?: string; error?: string; id: string }) {
  const note = error ?? help;
  return (
    <div className="field" data-bad={error ? "" : undefined}>
      <label htmlFor={id}>{label}</label>
      <input id={id} aria-describedby={note ? `${id}-note` : undefined} aria-invalid={error ? true : undefined} {...input} />
      {note && (
        <span className="help" id={`${id}-note`}>
          {note}
        </span>
      )}
    </div>
  );
}

/** Editorial heading: placard face, with an optional standfirst. */
export function Heading({ title, standfirst, level = 1 }: { title: string; standfirst?: ReactNode; level?: 1 | 2 }) {
  const Tag = level === 1 ? "h1" : "h2";
  return (
    <header className="mb-5">
      <Tag className={level === 1 ? "editorial-title" : "editorial-heading"}>{title}</Tag>
      {standfirst && <p className="muted mt-2 max-w-[62ch]">{standfirst}</p>}
    </header>
  );
}

/** A sheet of paper. The stock names the document's state; never pick one for decoration. */
export function Paper({
  stock = "white",
  title,
  aside,
  children,
  className = "",
}: {
  stock?: "white" | "blue" | "yellow" | "pink";
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`sheet ${stock} ${className}`} aria-label={title}>
      <div className="stock">
        <b>{title}</b>
        {aside && <span>{aside}</span>}
      </div>
      {children}
    </section>
  );
}

/** An ordered list of proceedings, one line each. */
export function ProceduralRegister({ items }: { items: { label: string; status?: string; current?: boolean }[] }) {
  return (
    <ol className="steps">
      {items.map((item) => (
        <li key={item.label} aria-current={item.current ? "step" : undefined}>
          <span>{item.label}</span>
          {item.status && <span>{item.status}</span>}
        </li>
      ))}
    </ol>
  );
}

export function DataTable<Row extends { id: string | number }>({
  caption,
  columns,
  rows,
  empty,
}: {
  caption: string;
  columns: { header: string; cell: (row: Row) => ReactNode }[];
  rows: Row[];
  empty: ReactNode;
}) {
  if (!rows.length) return <>{empty}</>;
  return (
    <div className="overflow-x-auto">
      <table className="data-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.header} scope="col">
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              {columns.map((c) => (
                <td key={c.header}>{c.cell(row)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A slip passed to the Chair. `live` only when proceedings cannot continue. */
export function Notice({ children, action, live }: { children: ReactNode; action?: ReactNode; live?: boolean }) {
  return (
    <div className={`notice ${live ? "live" : ""}`} role={live ? "alert" : "status"}>
      <p className="m-0">{children}</p>
      {action}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="empty-state">
      <h2 className="editorial-heading">{title}</h2>
      <p className="muted mt-2">{children}</p>
    </div>
  );
}

/** Marks unbuilt functionality so that it cannot be mistaken for a working screen. */
export function Placeholder({ title, willDo }: { title: string; willDo: string[] }) {
  return (
    <>
      <Heading title={title} />
      <div className="placeholder">
        <p className="m-0 font-semibold">Placeholder. Nothing on this page works yet.</p>
        <p className="muted mb-0 mt-3">Planned for this section:</p>
        <ul className="muted mb-0 mt-1 list-disc pl-5">
          {willDo.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
    </>
  );
}
