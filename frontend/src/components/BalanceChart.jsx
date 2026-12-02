import { useEffect, useMemo, useRef, useState } from 'react';
import { BALANCE_COLOR, formatMoney, formatMoneyShort } from '../treasuryConfig';
import { formatDate } from '../utils';

const DAY = 86400000;
const dayOf = (iso) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / DAY;
const isoOf = (day) => new Date(day * DAY).toISOString().slice(0, 10);
const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

// Graduations « rondes » de l'axe des montants
function niceTicks(min, max, count = 4) {
  if (min === max) {
    min -= 100;
    max += 100;
  }
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 100) / 100);
  return ticks;
}

/**
 * Courbe en escalier du solde (le solde ne change qu'aux dates d'opération), avec repère et bulle au survol.
 * points : [{ date, balance }] triés ; title : nom de la courbe.
 */
export default function BalanceChart({ points, title }) {
  const wrapRef = useRef(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState(null); // jour survolé

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(280, Math.round(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const height = 220;
  const pad = { top: 12, right: 14, bottom: 26, left: width < 420 ? 52 : 70 };
  const chart = useMemo(() => {
    if (points.length === 0) return null;
    const d0 = dayOf(points[0].date);
    const d1 = Math.max(dayOf(points[points.length - 1].date), d0 + 1);
    const values = points.map((p) => p.balance);
    const ticks = niceTicks(Math.min(0, ...values), Math.max(...values));
    const y0 = ticks[0];
    const y1 = ticks[ticks.length - 1];
    const x = (day) => pad.left + ((day - d0) / (d1 - d0)) * (width - pad.left - pad.right);
    const y = (v) => pad.top + (1 - (v - y0) / (y1 - y0)) * (height - pad.top - pad.bottom);
    // Escalier : horizontal jusqu'au jour suivant, puis vertical
    let d = `M ${x(dayOf(points[0].date))} ${y(points[0].balance)}`;
    for (let i = 1; i < points.length; i += 1) {
      d += ` H ${x(dayOf(points[i].date))} V ${y(points[i].balance)}`;
    }
    // Repères de mois (premier jour de chaque mois), espacés selon la largeur
    const months = [];
    const start = new Date(d0 * DAY);
    const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + (start.getUTCDate() > 1 ? 1 : 0), 1));
    while (cursor.getTime() / DAY <= d1) {
      months.push(cursor.getTime() / DAY);
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
    const every = Math.max(1, Math.ceil((months.length * 46) / (width - pad.left - pad.right)));
    return { d0, d1, ticks, x, y, d, months: months.filter((_, i) => i % every === 0) };
  }, [points, width, pad.left, pad.right, pad.top, pad.bottom]);

  if (!chart) return null;
  const { d0, d1, ticks, x, y, d, months } = chart;

  const valueAt = (day) => {
    let value = points[0].balance;
    for (const p of points) {
      if (dayOf(p.date) <= day) value = p.balance;
      else break;
    }
    return value;
  };
  const onMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * width;
    const day = Math.round(d0 + ((px - pad.left) / (width - pad.left - pad.right)) * (d1 - d0));
    setHover(Math.min(d1, Math.max(d0, day)));
  };
  const onKey = (e) => {
    const step = e.shiftKey ? 30 : 1;
    if (e.key === 'ArrowRight') setHover((h) => Math.min(d1, (h ?? d1) + step));
    else if (e.key === 'ArrowLeft') setHover((h) => Math.max(d0, (h ?? d1) - step));
    else return;
    e.preventDefault();
  };

  const last = points[points.length - 1];
  const min = points.reduce((m, p) => (p.balance < m.balance ? p : m), points[0]);
  const hoverValue = hover !== null ? valueAt(hover) : null;
  const tipLeft = hover !== null ? (x(hover) / width) * 100 : 0;

  return (
    <div className="balance-chart" ref={wrapRef}>
      <p className="sr-only">
        {title} : {formatMoney(points[0].balance)} le {formatDate(points[0].date)}, {formatMoney(last.balance)} le {formatDate(last.date)} ; point le
        plus bas {formatMoney(min.balance)} le {formatDate(min.date)}. Flèches gauche et droite pour parcourir les jours.
      </p>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        height={height}
        role="img"
        aria-label={`Courbe : ${title}`}
        tabIndex={0}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
        onKeyDown={onKey}
        onBlur={() => setHover(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} className={t === 0 ? 'chart-zero' : 'chart-grid'} />
            <text x={pad.left - 8} y={y(t)} className="chart-tick" textAnchor="end" dominantBaseline="middle">
              {formatMoneyShort(t)}
            </text>
          </g>
        ))}
        {months.map((m) => {
          const date = new Date(m * DAY);
          return (
            <text key={m} x={x(m)} y={height - 8} className="chart-tick" textAnchor="middle">
              {MONTHS[date.getUTCMonth()]}
              {date.getUTCMonth() === 0 ? ` ${String(date.getUTCFullYear()).slice(2)}` : ''}
            </text>
          );
        })}
        <path d={d} fill="none" stroke={BALANCE_COLOR} strokeWidth="2" strokeLinejoin="round" />
        <circle cx={x(dayOf(last.date))} cy={y(last.balance)} r="4" fill={BALANCE_COLOR} stroke="#fff" strokeWidth="2" />
        {hover !== null && (
          <g className="chart-hover">
            <line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={height - pad.bottom} className="chart-crosshair" />
            <circle cx={x(hover)} cy={y(hoverValue)} r="5" fill={BALANCE_COLOR} stroke="#fff" strokeWidth="2" />
          </g>
        )}
      </svg>
      {hover !== null && (
        <div className={`chart-tooltip ${tipLeft > 65 ? 'is-left' : ''}`} style={{ left: `${tipLeft}%` }} role="status">
          <span className="chart-tooltip-date">{formatDate(isoOf(hover))}</span>
          <strong>{formatMoney(hoverValue)}</strong>
        </div>
      )}
    </div>
  );
}
