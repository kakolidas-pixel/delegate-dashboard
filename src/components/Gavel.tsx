"use client";

import { useEffect, useRef, useState, type Ref } from "react";

/**
 * Two knocks for anything the record cannot take back. The first press arms and
 * says what the second will do. It disarms after four seconds or on leaving. A
 * double-click or a held key is one knock, not two. The server still checks
 * permission and state.
 */
export function Gavel({
  label,
  again = `Press again to ${label.toLowerCase()}`,
  onConfirm,
  disabled,
  ref,
}: {
  label: string;
  again?: string;
  onConfirm: () => void;
  disabled?: boolean;
  ref?: Ref<HTMLButtonElement>;
}) {
  const [armed, setArmed] = useState(false);
  const at = useRef(0);
  useEffect(() => {
    if (!armed) return;
    const timeout = window.setTimeout(() => setArmed(false), 4000);
    return () => window.clearTimeout(timeout);
  }, [armed]);

  return (
    <button
      ref={ref}
      type="button"
      className="gavel"
      data-knock={armed ? 1 : 0}
      disabled={disabled}
      aria-live="polite"
      onBlur={() => setArmed(false)}
      onKeyDown={(e) => e.repeat && e.preventDefault()}
      onClick={(e) => {
        if (!armed) {
          at.current = e.timeStamp;
          setArmed(true);
        } else if (e.timeStamp - at.current > 350) {
          setArmed(false);
          onConfirm();
        }
      }}
    >
      <i />
      <i />
      <span>{armed ? again : label}</span>
    </button>
  );
}
