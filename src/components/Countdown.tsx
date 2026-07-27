import { useEffect, useState } from 'react';

/** Counts down from a server-supplied number of seconds, ticking locally. */
export function Countdown({ seconds, onDone, prefix = '' }: {
  seconds: number;
  onDone?: () => void;
  prefix?: string;
}) {
  const [left, setLeft] = useState(seconds);

  useEffect(() => setLeft(seconds), [seconds]);

  useEffect(() => {
    if (left <= 0) return;
    const t = setInterval(() => {
      setLeft((n) => {
        if (n <= 1) { onDone?.(); return 0; }
        return n - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [left <= 0, onDone]);

  return <>{prefix}{formatLeft(left)}</>;
}

export function formatLeft(total: number) {
  if (total <= 0) return 'ended';
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}
