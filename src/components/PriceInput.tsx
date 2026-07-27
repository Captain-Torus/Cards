/** The currency of the card world. A diamond, because it's a card suit. */
export const CURRENCY = '\u25c6';

export function money(n: number) {
  return `${CURRENCY}${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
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
        {CURRENCY}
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
