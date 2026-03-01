import { useRef, useState } from "react";
import { timecode } from "./cutTiming";
export function TimeField({
  value,
  label,
  change,
}: {
  value: number;
  label: string;
  change: (n: number) => void;
}) {
  const cancel = useRef(false);
  const [raw, set] = useState<string | null>(null);
  return (
    <input
      className="cut-time"
      aria-label={label}
      value={raw ?? timecode(value)}
      required
      pattern="[0-9]+(:[0-9]+){0,2}([.][0-9]+)?"
      onFocus={(e) => e.target.select()}
      onChange={(e) => set(e.target.value)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter" && e.currentTarget.reportValidity()) e.currentTarget.blur();
        if (e.key === "Escape") {
          cancel.current = true;
          e.currentTarget.blur();
        }
      }}
      onBlur={(e) => {
        if (cancel.current) {
          cancel.current = false;
          set(null);
          return;
        }
        if (raw === null) return;
        const parts = e.currentTarget.value.trim().split(":");
        set(null);
        if (parts.length <= 3 && parts.every((p) => /^\d+(\.\d+)?$/.test(p)))
          change(Math.round(parts.reduce((v, p) => v * 60 + Number(p), 0) * 1000));
      }}
    />
  );
}
