/** Cash amounts everywhere in the market are shown the same way. */
export function money(n: number) {
  return `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function PriceInput({ value, onChange, autoFocus, onEnter }: {
  value: string;
  onChange: (v: string) => void;
  autoFocus?: boolean;
  onEnter?: () => void;
}) {
  return (
    <div className="relative">
      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9fb8a8] font-semibold pointer-events-none">
        $
      </span>
      <input
        className="field pl-7"
        type="number"
        min="0"
        step="0.01"
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && onEnter?.()}
      />
    </div>
  );
}
