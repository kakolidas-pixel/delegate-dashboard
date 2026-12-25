"use client";

import { useDelegations } from "./Provider";

/** Present delegations only: nobody absent can be recognised or move anything. */
export function DelegationSelect({
  id,
  label,
  value,
  onChange,
  none = "Choose a delegation",
}: {
  id: string;
  label: string;
  value: number | null;
  onChange: (id: number | null) => void;
  none?: string;
}) {
  const { present } = useDelegations();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
        <option value="">{none}</option>
        {present.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name}
          </option>
        ))}
      </select>
    </div>
  );
}
