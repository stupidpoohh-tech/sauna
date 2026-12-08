/**
 * Draws one plan object (top-down vector module) inside its own local box (0,0)-(w,h).
 * Shared by the editor, read-only viewers and thumbnails.
 */
import { facilityArt } from './facilityArt';
import { memo } from 'react';
import { getModule } from '@/lib/floorplan/modules';
import { insetShapePath, shapePath } from '@/lib/floorplan/geometry';
import type { PlanObject } from '@/lib/floorplan/types';

const INK = '#4F5752';

export function shade(hex: string, amount: number): string {
  // mix toward ink (#2A302D) by amount (0..1)
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return INK;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const t = [42, 48, 45];
  const mix = (c: number, i: number) => Math.round(c + (t[i] - c) * amount);
  return `#${[mix(r, 0), mix(g, 1), mix(b, 2)].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

const NS = { vectorEffect: 'non-scaling-stroke' as const };

interface Props {
  o: PlanObject;
  uid: string; // unique prefix for clip ids within one svg
  showSmallLabels?: boolean;
}

function Label({ o, small }: { o: PlanObject; small: boolean }) {
  const def = getModule(o.subtype);
  const w = o.width;
  const h = o.height;
  if (def.glyph === 'wall' || def.glyph === 'column' || def.glyph === 'door' || def.glyph === 'window' || def.glyph === 'tv') return null;
  const minSide = Math.min(w, h);
  if (!small && minSide < 56 && def.glyph !== 'text' && def.glyph !== 'zone' && def.glyph !== 'outline' && def.glyph !== 'passage') return null;
  const fs = Math.max(9, Math.min(17, minSide / 4.6));
  const temp = o.temperature != null && minSide >= 70 ? `${o.temperature}°` : null;
  // keep text upright regardless of object rotation
  const upright = `rotate(${-o.rotation} ${w / 2} ${h / 2})`;
  if (def.glyph === 'zone' || def.glyph === 'outline') {
    return (
      <text x={10} y={18} fontSize={13} fill={shade(o.color, 0.6)} fontWeight={600} letterSpacing={0.5} style={{ userSelect: 'none' }}>
        {o.label}
      </text>
    );
  }
  let cy = h / 2;
  if (o.shape === 'semicircle') cy = h * 0.68;
  if (o.shape === 'corner') cy = h * 0.66;
  const cx = o.shape === 'corner' ? w * 0.36 : o.shape === 'lshape' ? w * 0.5 : w / 2;
  const ly = o.shape === 'lshape' ? Math.min(w, h) * 0.24 : cy;
  return (
    <g transform={upright} stroke="white" strokeWidth={3} strokeLinejoin="round" paintOrder="stroke" style={{ pointerEvents: 'none', userSelect: 'none' }}>
      <text x={cx} y={temp ? ly - fs * 0.15 : ly} fontSize={fs} textAnchor="middle" dominantBaseline="middle" fill={shade(o.color, 0.78)} fontWeight={550}>
        {o.label}
      </text>
      {temp && (
        <text x={cx} y={ly + fs * 1.05} fontSize={fs * 0.78} textAnchor="middle" dominantBaseline="middle" fill={shade(o.color, 0.6)} style={{ fontVariantNumeric: 'tabular-nums' }}>
          {temp}
        </text>
      )}
    </g>
  );
}

function Glyph({ o, uid }: { o: PlanObject; uid: string }) {
  const def = getModule(o.subtype);
  const w = o.width;
  const h = o.height;
  const fill = o.color;
  const line = shade(fill, 0.45);
  const soft = shade(fill, 0.22);
  const d = shapePath(o.shape, w, h);
  const clipId = `${uid}-c-${o.id}`;
  const shapeClip = (
    <defs>
      <clipPath id={clipId}>
        <path d={d} />
      </clipPath>
    </defs>
  );

  const asset = facilityArt(o, def);
  if (asset) {
    return <image href={`/editor/${asset}.webp`} width={w} height={h} preserveAspectRatio={def.type === 'bath' ? 'none' : 'xMidYMid meet'} pointerEvents="none" />;
  }
  switch (def.glyph) {
    case 'water': {
      const inset = insetShapePath(o.shape, w, h, Math.min(6, Math.min(w, h) / 8));
      const cold = o.subtype === 'cold_bath';
      const pattern = uid + '-water-' + o.id;
      return (
        <>
          <defs><pattern id={pattern} patternUnits="userSpaceOnUse" width="26" height="20">
            <path d="M1 7h6V5h6m4 10h6" fill="none" stroke="#fff" opacity=".8" strokeWidth="2"/>
            {cold ? <path d="M18 2h4v4h-4z" fill="#d3fbff" stroke="#347ab4"/> : <path d="M4 18v-3h2v-3" fill="none" stroke="#fff" strokeWidth="1.5"/>}
          </pattern></defs>
          <path d={d} fill={fill} stroke="#263f67" strokeWidth="2" {...NS}/>
          {inset && <g transform={inset.transform}>
            <path d={inset.d} fill={cold ? '#46bfea' : '#83d8da'} stroke={line} strokeWidth="1.5" {...NS}/>
            <path d={inset.d} fill={'url(#' + pattern + ')'}/>
          </g>}
        </>
      );
    }
    case 'wood': {
      const step = Math.max(10, Math.min(18, w / 10));
      const lines = [];
      for (let x = step; x < w; x += step) lines.push(<line key={x} x1={x} y1={0} x2={x} y2={h} stroke={soft} strokeOpacity={0.55} strokeWidth={0.8} {...NS} />);
      return (
        <>
          {shapeClip}
          <path d={d} fill={fill} />
          <g clipPath={`url(#${clipId})`}>{lines}</g>
          <path d={d} fill="none" stroke={line} strokeWidth={1.4} {...NS} />
        </>
      );
    }
    case 'steam':
    case 'dots': {
      const step = def.glyph === 'dots' ? 9 : 16;
      const r = def.glyph === 'dots' ? 1.1 : 1.8;
      const dots = [];
      for (let y = step / 2; y < h; y += step)
        for (let x = step / 2 + ((y / step) % 2 ? step / 2 : 0); x < w; x += step) dots.push(<circle key={`${x}-${y}`} cx={x} cy={y} r={r} fill={line} fillOpacity={0.28} />);
      return (
        <>
          {shapeClip}
          <path d={d} fill={fill} />
          <g clipPath={`url(#${clipId})`}>{dots}</g>
          <path d={d} fill="none" stroke={line} strokeWidth={1.4} {...NS} />
        </>
      );
    }
    case 'dome': {
      return (
        <>
          {shapeClip}
          <path d={d} fill={fill} stroke={line} strokeWidth={1.4} {...NS} />
          <g clipPath={`url(#${clipId})`} fill="none" stroke={line} strokeOpacity={0.35} strokeWidth={1} {...NS}>
            <ellipse cx={w / 2} cy={h / 2} rx={w * 0.34} ry={h * 0.34} {...NS} />
            <ellipse cx={w / 2} cy={h / 2} rx={w * 0.18} ry={h * 0.18} {...NS} />
          </g>
        </>
      );
    }
    case 'room':
    case 'custom': {
      const inset = def.glyph === 'room' ? insetShapePath(o.shape, w, h, 5) : null;
      return (
        <>
          <path d={d} fill={fill} stroke={line} strokeWidth={1.4} {...NS} />
          {inset && <path d={inset.d} transform={inset.transform} fill="none" stroke={line} strokeOpacity={0.3} strokeWidth={0.8} {...NS} />}
        </>
      );
    }
    case 'seated_shower': {
      const s = Math.min(w, h);
      return (
        <>
          <rect x={0.5} y={0.5} width={w - 1} height={h - 1} rx={3} fill={fill} stroke={soft} strokeWidth={0.8} {...NS} />
          <rect x={w * 0.3} y={h * 0.04} width={w * 0.4} height={h * 0.13} rx={1.5} fill={INK} fillOpacity={0.75} />
          <circle cx={w / 2} cy={h * 0.27} r={s * 0.06} fill="#fff" stroke={INK} strokeWidth={0.8} {...NS} />
          <circle cx={w / 2} cy={h * 0.66} r={s * 0.19} fill="#fff" stroke={INK} strokeOpacity={0.7} strokeWidth={1} {...NS} />
        </>
      );
    }
    case 'standing_shower': {
      const s = Math.min(w, h);
      return (
        <>
          <rect x={0.5} y={0.5} width={w - 1} height={h - 1} rx={2} fill={fill} stroke={line} strokeWidth={1} {...NS} />
          <circle cx={w / 2} cy={h * 0.2} r={s * 0.12} fill="#fff" stroke={INK} strokeWidth={0.9} {...NS} />
          <circle cx={w / 2} cy={h * 0.62} r={s * 0.07} fill="none" stroke={INK} strokeOpacity={0.6} strokeWidth={0.8} {...NS} />
          <line x1={w * 0.15} y1={h * 0.85} x2={w * 0.85} y2={h * 0.85} stroke={line} strokeOpacity={0.5} strokeWidth={0.8} {...NS} />
        </>
      );
    }
    case 'scrub_table':
      return (
        <>
          <rect x={0.5} y={0.5} width={w - 1} height={h - 1} rx={Math.min(w, h) * 0.18} fill={fill} stroke={line} strokeWidth={1.2} {...NS} />
          <rect x={w * 0.2} y={h * 0.06} width={w * 0.6} height={h * 0.16} rx={3} fill="#fff" fillOpacity={0.7} stroke={line} strokeOpacity={0.5} strokeWidth={0.8} {...NS} />
        </>
      );
    case 'washbasin':
      return (
        <>
          <rect x={0.5} y={0.5} width={w - 1} height={h - 1} rx={2} fill={fill} stroke={line} strokeWidth={1} {...NS} />
          <ellipse cx={w / 2} cy={h * 0.55} rx={w * 0.3} ry={h * 0.28} fill="#fff" stroke={line} strokeWidth={0.9} {...NS} />
          <circle cx={w / 2} cy={h * 0.16} r={Math.min(w, h) * 0.06} fill={INK} fillOpacity={0.7} />
        </>
      );
    case 'locker':
      return (
        <>
          <rect x={0.5} y={0.5} width={w - 1} height={h - 1} fill={fill} stroke={line} strokeWidth={1} {...NS} />
          <line x1={w / 2} y1={h * 0.1} x2={w / 2} y2={h * 0.9} stroke={line} strokeOpacity={0.55} strokeWidth={0.8} {...NS} />
          <circle cx={w * 0.4} cy={h * 0.5} r={Math.min(w, h) * 0.035} fill={INK} />
          <circle cx={w * 0.6} cy={h * 0.5} r={Math.min(w, h) * 0.035} fill={INK} />
        </>
      );
    case 'vanity':
      return (
        <>
          <rect x={0.5} y={0.5} width={w - 1} height={h * 0.55} rx={2} fill={fill} stroke={line} strokeWidth={1} {...NS} />
          <line x1={w * 0.1} y1={h * 0.1} x2={w * 0.9} y2={h * 0.1} stroke="#9cb9c6" strokeWidth={2} {...NS} />
          <circle cx={w / 2} cy={h * 0.8} r={Math.min(w * 0.14, h * 0.17)} fill="#fff" stroke={line} strokeWidth={0.9} {...NS} />
        </>
      );
    case 'purifier':
      return (
        <>
          <rect x={0.5} y={0.5} width={w - 1} height={h - 1} rx={3} fill={fill} stroke={line} strokeWidth={1} {...NS} />
          <circle cx={w / 2} cy={h / 2} r={Math.min(w, h) * 0.22} fill="#fff" stroke="#6e9aad" strokeWidth={1} {...NS} />
        </>
      );
    case 'fan': {
      const r = Math.min(w, h) / 2 - 1;
      return (
        <g transform={`translate(${w / 2} ${h / 2})`}>
          <circle r={r} fill={fill} stroke={line} strokeWidth={1} {...NS} />
          {[0, 120, 240].map((a) => (
            <ellipse key={a} cx={0} cy={-r * 0.45} rx={r * 0.2} ry={r * 0.42} transform={`rotate(${a})`} fill={line} fillOpacity={0.35} />
          ))}
          <circle r={r * 0.12} fill={INK} />
        </g>
      );
    }
    case 'scale':
      return (
        <>
          <rect x={0.5} y={0.5} width={w - 1} height={h - 1} rx={Math.min(w, h) * 0.2} fill={fill} stroke={line} strokeWidth={1} {...NS} />
          <rect x={w * 0.3} y={h * 0.18} width={w * 0.4} height={h * 0.18} rx={1} fill={INK} fillOpacity={0.7} />
        </>
      );
    case 'chair':
      return (
        <>
          <rect x={w * 0.1} y={h * 0.25} width={w * 0.8} height={h * 0.68} rx={3} fill={fill} stroke={line} strokeWidth={1} {...NS} />
          <rect x={w * 0.1} y={h * 0.06} width={w * 0.8} height={h * 0.14} rx={2} fill={line} fillOpacity={0.6} />
        </>
      );
    case 'table':
      return <path d={d} fill={fill} stroke={line} strokeWidth={1.2} {...NS} />;
    case 'platform': {
      const lines = [];
      const step = Math.max(10, h / 6);
      for (let y = step; y < h - 2; y += step) lines.push(<line key={y} x1={2} y1={y} x2={w - 2} y2={y} stroke={soft} strokeOpacity={0.6} strokeWidth={0.8} {...NS} />);
      return (
        <>
          <rect x={0.5} y={0.5} width={w - 1} height={h - 1} rx={3} fill={fill} stroke={line} strokeWidth={1.2} {...NS} />
          {lines}
        </>
      );
    }
    case 'bed':
      return (
        <>
          <rect x={0.5} y={0.5} width={w - 1} height={h - 1} rx={4} fill={fill} stroke={line} strokeWidth={1.2} {...NS} />
          <rect x={w * 0.14} y={h * 0.06} width={w * 0.72} height={h * 0.18} rx={4} fill="#fff" stroke={line} strokeOpacity={0.5} strokeWidth={0.8} {...NS} />
          <line x1={2} y1={h * 0.36} x2={w - 2} y2={h * 0.36} stroke={line} strokeOpacity={0.4} strokeWidth={0.8} {...NS} />
        </>
      );
    case 'bench':
      return (
        <>
          <rect x={0.5} y={0.5} width={w - 1} height={h - 1} rx={2} fill={fill} stroke={line} strokeWidth={1.1} {...NS} />
          <line x1={3} y1={h / 3} x2={w - 3} y2={h / 3} stroke={soft} strokeOpacity={0.6} strokeWidth={0.8} {...NS} />
          <line x1={3} y1={(2 * h) / 3} x2={w - 3} y2={(2 * h) / 3} stroke={soft} strokeOpacity={0.6} strokeWidth={0.8} {...NS} />
        </>
      );
    case 'tv':
      return <rect x={0} y={0} width={w} height={h} rx={1.5} fill={fill} />;
    case 'wall':
      return <rect x={0} y={0} width={w} height={h} fill={fill} />;
    case 'column':
      return (
        <>
          <rect x={0} y={0} width={w} height={h} fill={fill} />
          <path d={`M0 0 L${w} ${h} M${w} 0 L0 ${h}`} stroke="#fff" strokeOpacity={0.45} strokeWidth={0.8} {...NS} />
        </>
      );
    case 'door': {
      return (
        <>
          <path d={`M0 ${h} L0 0 A${w} ${h} 0 0 1 ${w} ${h}`} fill="#fff" fillOpacity={0.6} stroke={INK} strokeWidth={1} strokeDasharray="3 3" {...NS} />
          <line x1={0} y1={h} x2={0} y2={0} stroke={INK} strokeWidth={2.2} {...NS} />
          <line x1={0} y1={h} x2={w} y2={h} stroke={INK} strokeOpacity={0.35} strokeWidth={1} {...NS} />
        </>
      );
    }
    case 'window':
      return (
        <>
          <rect x={0} y={0} width={w} height={h} fill={fill} stroke={INK} strokeWidth={1} {...NS} />
          <line x1={0} y1={h / 2} x2={w} y2={h / 2} stroke={INK} strokeOpacity={0.6} strokeWidth={0.8} {...NS} />
        </>
      );
    case 'stairs': {
      const lines = [];
      const step = Math.max(8, Math.min(14, h / 8));
      for (let y = step; y < h; y += step) lines.push(<line key={y} x1={0} y1={y} x2={w} y2={y} stroke={INK} strokeOpacity={0.45} strokeWidth={0.8} {...NS} />);
      return (
        <>
          <rect x={0} y={0} width={w} height={h} fill={fill} stroke={INK} strokeWidth={1.2} {...NS} />
          {lines}
          <path d={`M${w / 2} ${h * 0.85} V${h * 0.15} M${w / 2 - 6} ${h * 0.15 + 8} L${w / 2} ${h * 0.15} L${w / 2 + 6} ${h * 0.15 + 8}`} fill="none" stroke={INK} strokeWidth={1.3} {...NS} />
        </>
      );
    }
    case 'passage':
      return <rect x={0} y={0} width={w} height={h} fill="#fff" fillOpacity={0.4} stroke={INK} strokeOpacity={0.45} strokeWidth={1} strokeDasharray="6 4" {...NS} />;
    case 'outline':
      return <rect x={0} y={0} width={w} height={h} fill="none" stroke={INK} strokeWidth={3} />;
    case 'zone':
      return <path d={d} fill={fill} fillOpacity={0.55} stroke={shade(fill, 0.5)} strokeWidth={1.2} strokeDasharray="7 5" {...NS} />;
    case 'text':
      return null;
    default:
      return <path d={d} fill={fill} stroke={line} strokeWidth={1.2} {...NS} />;
  }
}

function TextObject({ o }: { o: PlanObject }) {
  const fs = o.fontSize ?? Math.max(12, Math.min(40, o.height * 0.55));
  return (
    <text
      x={o.width / 2}
      y={o.height / 2}
      fontSize={fs}
      textAnchor="middle"
      dominantBaseline="middle"
      fill={o.color}
      fontWeight={600}
      style={{ userSelect: 'none' }}
    >
      {o.label}
    </text>
  );
}

export const ObjectShape = memo(function ObjectShape({ o, uid, showSmallLabels = false }: Props) {
  const def = getModule(o.subtype);
  return (
    <g transform={`translate(${o.x} ${o.y}) rotate(${o.rotation} ${o.width / 2} ${o.height / 2})`} data-object-id={o.id}>
      {/* invisible hit area keeps thin modules (walls, doors) easy to grab */}
      <rect x={-4} y={-4} width={o.width + 8} height={o.height + 8} fill="transparent" />
      {def.glyph === 'text' ? <TextObject o={o} /> : <Glyph o={o} uid={uid} />}
      {def.glyph !== 'text' && <Label o={o} small={showSmallLabels} />}
    </g>
  );
});
