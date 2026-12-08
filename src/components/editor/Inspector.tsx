import { facilityArt } from '@/components/plan/facilityArt';
import { useEffect, useState } from 'react';
import { ArrowDownToLine, ArrowUpToLine, ChevronDown, ChevronUp, Copy, Group, Lock, RotateCcw, RotateCw, Trash2, Unlock, X } from 'lucide-react';
import { useEditor } from '@/stores/editor';
import { COLOR_SWATCHES, getModule, SHAPE_LABEL, keepsAspect } from '@/lib/floorplan/modules';
import { applyShape } from '@/lib/floorplan/ops';
import { normalizeAngle } from '@/lib/floorplan/geometry';
import type { PlanObject } from '@/lib/floorplan/types';
import { Button, IconButton, Input, Textarea, RatingInput } from '@/components/ui';
import { cn } from '@/lib/cn';

/** Number input that commits on blur/Enter (so typing doesn't create one history step per key). */
function NumField({ label, value, onCommit, min, max, step = 1, suffix }: { label: string; value: number; onCommit: (v: number) => void; min?: number; max?: number; step?: number; suffix?: string }) {
  const [text, setText] = useState(String(Math.round(value * 10) / 10));
  useEffect(() => setText(String(Math.round(value * 10) / 10)), [value]);
  const commit = () => {
    if (!text.trim()) return setText(String(value));
    let n = Number(text);
    if (!Number.isFinite(n)) return setText(String(value));
    if (min != null) n = Math.max(min, n);
    if (max != null) n = Math.min(max, n);
    if (n !== value) onCommit(n);
    else setText(String(Math.round(value * 10) / 10));
  };
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] text-mute">{label}</span>
      <div className="relative">
        <Input
          inputMode="decimal"
          value={text}
          step={step}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
          className="h-9 px-2 text-[14px] num"
          aria-label={label}
        />
        {suffix && <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[12px] text-mute">{suffix}</span>}
      </div>
    </label>
  );
}

function TextField({ label, value, onCommit, multiline, placeholder, maxLength }: { label: string; value: string; onCommit: (v: string) => void; multiline?: boolean; placeholder?: string; maxLength?: number }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => text !== value && onCommit(text);
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] text-mute">{label}</span>
      {multiline ? (
        <Textarea value={text} maxLength={maxLength} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={commit} className="min-h-16 text-[14px]" />
      ) : (
        <Input value={text} maxLength={maxLength} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()} className="h-9 px-2 text-[14px]" />
      )}
    </label>
  );
}

export function Inspector({ onClose, onRepeatFrom, className }: { onClose: () => void; onRepeatFrom: (subtype: string) => void; className?: string }) {
  const selection = useEditor((s) => s.selection);
  const objects = useEditor((s) => s.doc.objects);
  const st = useEditor.getState();
  const selected = objects.filter((o) => selection.includes(o.id));
  if (selected.length === 0) return null;

  const allLocked = selected.every((o) => o.locked);

  if (selected.length > 1) {
    return (
      <div className={cn('space-y-3 p-4', className)} data-testid="inspector">
        <div className="flex items-center justify-between">
          <p className="text-[14px] font-semibold">{selected.length}개 선택됨</p>
          <IconButton label="선택 해제" onClick={onClose}>
            <X className="size-4" />
          </IconButton>
        </div>
        <LayerAndActions ids={selection} locked={allLocked} />
      </div>
    );
  }

  const o = selected[0];
  const def = getModule(o.subtype);
  const upd = (patch: Partial<PlanObject>) => st.update(o.id, patch);
  const isText = o.subtype === 'text';
  const groupSize = o.groupId ? objects.filter((x) => x.groupId === o.groupId).length : 0;

  return (
    <div className={cn('space-y-4 p-4', className)} data-testid="inspector">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="eyebrow">{def.label}</p>
          <p className="truncate text-[15px] font-semibold">{o.label || def.label}</p>
        </div>
        <IconButton label="선택 해제" onClick={onClose} className="-mr-2">
          <X className="size-4" />
        </IconButton>
      </div>

      <fieldset disabled={o.locked} className="space-y-4 disabled:opacity-60">
        <TextField label={isText ? '텍스트' : '표시 이름'} value={o.label} maxLength={60} onCommit={(v) => upd({ label: v })} />

        {def.shapes.length > 0 && (
          <div>
            <span className="mb-1 block text-[11px] text-mute">형태</span>
            <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="형태">
              {def.shapes.map((sh) => (
                <button
                  key={sh}
                  type="button"
                  role="radio"
                  aria-checked={o.shape === sh}
                  onClick={() => st.commit(objects.map((x) => (x.id === o.id ? applyShape(x, sh) : x)))}
                  className={cn('h-8 rounded-md border px-2.5 text-[12px]', o.shape === sh ? 'border-ink bg-ink text-white' : 'border-line-strong text-ink')}
                >
                  {SHAPE_LABEL[sh]}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-4 gap-2">
          <NumField label="X" value={o.x} onCommit={(v) => upd({ x: v })} />
          <NumField label="Y" value={o.y} onCommit={(v) => upd({ y: v })} />
          <NumField
            label="가로"
            value={o.width}
            min={4}
            onCommit={(v) => upd(keepsAspect(o.shape) ? { width: v, height: v } : { width: v })}
          />
          <NumField
            label="세로"
            value={o.height}
            min={4}
            onCommit={(v) => upd(keepsAspect(o.shape) ? { width: v, height: v } : { height: v })}
          />
        </div>

        <div>
          <span className="mb-1 block text-[11px] text-mute">회전</span>
          <div className="flex items-center gap-1">
            <IconButton label="왼쪽으로 15도" onClick={() => upd({ rotation: normalizeAngle(o.rotation - 15) })}>
              <RotateCcw className="size-4" />
            </IconButton>
            <input
              type="range"
              min={0}
              max={359}
              value={o.rotation}
              aria-label="회전 각도"
              onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); st.beginGesture(); }}
              onPointerUp={() => st.endGesture()}
              onPointerCancel={() => st.cancelGesture()}
              onLostPointerCapture={() => st.endGesture()}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (useEditor.getState().gestureBase) st.live(useEditor.getState().doc.objects.map((x) => (x.id === o.id ? { ...x, rotation: v } : x)));
                else upd({ rotation: v });
              }}
              className="h-10 flex-1 accent-pine"
            />
            <IconButton label="오른쪽으로 15도" onClick={() => upd({ rotation: normalizeAngle(o.rotation + 15) })}>
              <RotateCw className="size-4" />
            </IconButton>
            <div className="w-16">
              <NumField label="" value={o.rotation} suffix="°" onCommit={(v) => upd({ rotation: normalizeAngle(v) })} />
            </div>
          </div>
        </div>

        {!facilityArt(o, def) && <div>
          <span className="mb-1 block text-[11px] text-mute">색상</span>
          <div className="flex flex-wrap gap-1.5">
            {[...new Set([def.color, ...COLOR_SWATCHES])].map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`색상 ${c}`}
                aria-pressed={o.color.toLowerCase() === c.toLowerCase()}
                onClick={() => upd({ color: c })}
                className={cn('size-7 rounded-full border', o.color.toLowerCase() === c.toLowerCase() ? 'ring-2 ring-pine ring-offset-2' : 'border-line-strong')}
                style={{ background: c }}
              />
            ))}
          </div>
        </div>}

        {def.temperature && (
          <div className="w-32">
            <NumField
              label={def.temperature === 'water' ? '수온' : '실내 온도'}
              value={o.temperature ?? 0}
              suffix="°C"
              min={-30}
              max={120}
              onCommit={(v) => upd({ temperature: v })}
            />
            {o.temperature != null && (
              <button type="button" className="mt-1 text-[11px] text-mute underline" onClick={() => upd({ temperature: null })}>
                온도 지우기
              </button>
            )}
          </div>
        )}

        {!isText && def.glyph !== 'wall' && (
          <TextField label="시설 설명 (공개 시 함께 공개)" value={o.description ?? ''} maxLength={300} multiline onCommit={(v) => upd({ description: v || null })} placeholder="예: 창가 쪽, 수압이 센 편" />
        )}

        {def.facility && (
          <div className="rounded-md border border-dashed border-line-strong p-3">
            <p className="mb-2 text-[11px] text-mute">나만 보는 정보 · 공개 평면도에 포함되지 않습니다</p>
            <span className="mb-1 block text-[11px] text-mute">시설 만족도</span>
            <RatingInput value={o.personalRating ?? null} onChange={(v) => upd({ personalRating: v })} label="시설 만족도" />
            <div className="mt-2">
              <TextField label="개인 메모" value={o.personalNote ?? ''} maxLength={500} multiline onCommit={(v) => upd({ personalNote: v || null })} />
            </div>
          </div>
        )}
      </fieldset>

      {def.repeatable && !o.locked && (
        <Button size="sm" variant="quiet" onClick={() => onRepeatFrom(o.subtype)}>
          이 모듈 반복 배치
        </Button>
      )}
      {groupSize > 1 && (
        <Button size="sm" variant="ghost" onClick={() => st.selectGroup(o.groupId!)}>
          <Group className="size-4" /> 같은 묶음 {groupSize}개 선택
        </Button>
      )}

      <LayerAndActions ids={[o.id]} locked={Boolean(o.locked)} />
    </div>
  );
}

function LayerAndActions({ ids, locked }: { ids: string[]; locked: boolean }) {
  const st = useEditor.getState();
  return (
    <div className="space-y-3">
      <div>
        <span className="mb-1 block text-[11px] text-mute">레이어</span>
        <div className="flex gap-1">
          <IconButton label="맨 앞으로" onClick={() => st.layer(ids, 'front')}>
            <ArrowUpToLine className="size-4" />
          </IconButton>
          <IconButton label="앞으로" onClick={() => st.layer(ids, 'forward')}>
            <ChevronUp className="size-4" />
          </IconButton>
          <IconButton label="뒤로" onClick={() => st.layer(ids, 'backward')}>
            <ChevronDown className="size-4" />
          </IconButton>
          <IconButton label="맨 뒤로" onClick={() => st.layer(ids, 'back')}>
            <ArrowDownToLine className="size-4" />
          </IconButton>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => st.updateMany(ids, { locked: !locked })}>
          {locked ? <Unlock className="size-4" /> : <Lock className="size-4" />}
          {locked ? '잠금 해제' : '잠금'}
        </Button>
        <Button size="sm" onClick={() => st.duplicate(ids)}>
          <Copy className="size-4" /> 복제
        </Button>
        <Button size="sm" variant="danger" disabled={locked} onClick={() => st.remove(ids)}>
          <Trash2 className="size-4" /> 삭제
        </Button>
      </div>
    </div>
  );
}
