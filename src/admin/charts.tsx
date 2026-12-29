'use client';

import React, { useId, useState } from 'react';
import Link from 'next/link';

export type Unit = 'day' | 'week' | 'month';
export interface Step {
  /** First day, YYYY-MM-DD, where the reader is. */
  from: string;
  n: number;
}

const formats = {
  short: { day: { day: 'numeric', month: 'short' }, week: { day: 'numeric', month: 'short' }, month: { month: 'short' } },
  long: { day: { weekday: 'long', day: 'numeric', month: 'long' }, week: { day: 'numeric', month: 'long' }, month: { month: 'long', year: 'numeric' } },
} satisfies Record<string, Record<Unit, Intl.DateTimeFormatOptions>>;
const NOW: Record<Unit, string> = { day: 'today so far', week: 'this week so far', month: 'this month so far' };
const nameOf = (from: string, unit: Unit, length: 'short' | 'long') => new Intl.DateTimeFormat(undefined, formats[length][unit]).format(new Date(`${from}T00:00`));

/** The first round number at or above n whose half is a whole number too. */
function roundUp(n: number): number {
  for (let size = 1; ; size *= 10) for (const step of [4, 6, 8, 10, 12, 16, 20]) if (step * size >= n) return step * size;
}

/** One count per day, week or month as columns. Point at a column, or use the arrow keys, to read it; the table has every value. */
export function Columns({ title, steps, unit, one, many }: { title: string; steps: Step[]; unit: Unit; one: string; many: string }) {
  const [at, setAt] = useState<number | null>(null);
  const id = useId();
  const top = roundUp(Math.max(...steps.map((s) => s.n)));
  const last = steps.length - 1;
  const labelEvery = unit === 'day' ? 7 : 3;
  const total = steps.reduce((sum, s) => sum + s.n, 0);
  const say = (i: number) => `${unit === 'week' ? 'Week of ' : ''}${nameOf(steps[i].from, unit, 'long')}${i === last ? ` (${NOW[unit]})` : ''}`;
  const count = (n: number) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

  const point = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setAt(Math.min(last, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * steps.length))));
  };
  const move = (e: React.KeyboardEvent) => {
    const next = { ArrowLeft: Math.max(0, (at ?? steps.length) - 1), ArrowRight: Math.min(last, (at ?? -1) + 1), Home: 0, End: last }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setAt(next);
  };

  return (
    <figure className="adm-chart" aria-labelledby={id}>
      <figcaption id={id}><h3>{title}</h3><span className="adm-small">{count(total)}</span></figcaption>
      <div className="adm-chart-plot">
        {[top, top / 2, 0].map((v) => <span key={v} className="adm-chart-line" style={{ bottom: `${(v / top) * 100}%` }} aria-hidden><span>{v.toLocaleString()}</span></span>)}
        <div className="adm-chart-columns" tabIndex={0} role="group" aria-label={`${title}. Use the arrow keys to read each column.`}
          onPointerMove={point} onPointerDown={point} onPointerLeave={(e) => e.pointerType === 'mouse' && setAt(null)} onKeyDown={move} onFocus={(e) => e.currentTarget.matches(':focus-visible') && setAt(last)} onBlur={() => setAt(null)}>
          {steps.map((s, i) => <span key={s.from} className={i === at ? 'is-at' : undefined}><i style={{ height: s.n ? `max(2px, ${(s.n / top) * 100}%)` : 0 }} /></span>)}
        </div>
        {at !== null && steps[at] && (
          <div className="adm-chart-tip" style={{ left: `${((at + 0.5) / steps.length) * 100}%`, transform: `translateX(-${((at + 0.5) / steps.length) * 100}%)` }}>
            <strong>{count(steps[at].n)}</strong><span>{say(at)}</span>
          </div>
        )}
      </div>
      <div className="adm-chart-dates" aria-hidden>
        {steps.map((s, i) => (last - i) % labelEvery === 0 && <span key={s.from} style={{ left: `${((i + 0.5) / steps.length) * 100}%` }}>{nameOf(s.from, unit, 'short')}</span>)}
      </div>
      <span className="adm-heard" role="status">{at !== null && steps[at] ? `${say(at)}: ${count(steps[at].n)}` : ''}</span>
      <details className="adm-chart-table">
        <summary>Show as a table</summary>
        <div tabIndex={0} role="group" aria-label={`${title}, table`}>
          <table>
            <thead><tr><th scope="col">{unit === 'day' ? 'Day' : unit === 'week' ? 'Week of' : 'Month'}</th><th scope="col">{title.split(' per ')[0]}</th></tr></thead>
            <tbody>{steps.map((s) => <tr key={s.from}><th scope="row">{nameOf(s.from, unit, 'long')}</th><td>{s.n.toLocaleString()}</td></tr>).reverse()}</tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

/** Named amounts, largest first, on one common start line. The 6rem are kept free for the number behind the longest bar. */
export function Bars({ rows }: { rows: { id: string; name: string; n: number; href?: string }[] }) {
  const most = Math.max(1, ...rows.map((r) => r.n));
  return (
    <ul className="adm-bars">
      {rows.map((r) => (
        <li key={r.id}>{r.href ? <Link href={r.href}>{r.name}</Link> : <span>{r.name}</span>}<span className="adm-bar"><i className={r.n ? undefined : 'is-none'} style={{ width: `calc((100% - 6rem) * ${r.n / most})` }} /><b>{r.n.toLocaleString()}</b></span></li>
      ))}
    </ul>
  );
}
