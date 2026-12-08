import { useEffect, useState } from 'react';
import { MODULES } from '@/lib/floorplan/modules';
import { repeatObjects } from '@/lib/floorplan/ops';
import { snap } from '@/lib/floorplan/geometry';
import { useEditor } from '@/stores/editor';
import { Button, Field, Input, Segmented, Select, Sheet } from '@/components/ui';
import type { Pt } from '@/lib/floorplan/geometry';
import { ModulePreview } from './Palette';

export function RepeatDialog({ open, onClose, initialSubtype, origin }: { open: boolean; onClose: () => void; initialSubtype: string | null; origin: () => Pt }) {
  const repeatable = MODULES.filter((m) => m.repeatable);
  const [subtype, setSubtype] = useState(initialSubtype ?? 'seated_shower');
  const [count, setCount] = useState('10');
  const [direction, setDirection] = useState<'horizontal' | 'vertical'>('horizontal');
  const [gap, setGap] = useState('10');

  useEffect(() => {
    if (open && initialSubtype) setSubtype(initialSubtype);
  }, [open, initialSubtype]);

  const n = Math.floor(Number(count));
  const g = Number(gap);
  const valid = Number.isFinite(n) && n >= 1 && n <= 100 && Number.isFinite(g) && g >= 0 && g <= 400;
  const def = repeatable.find((m) => m.subtype === subtype) ?? repeatable[0];

  const place = () => {
    if (!valid) return;
    const st = useEditor.getState();
    const c = origin();
    const total = direction === 'horizontal' ? n * def.width + (n - 1) * g : def.width;
    const totalH = direction === 'vertical' ? n * def.height + (n - 1) * g : def.height;
    const start = { x: c.x - total / 2, y: c.y - totalH / 2 };
    const gs = st.doc.canvas.gridSize;
    const objs = repeatObjects(def.subtype, st.snap ? { x: snap(start.x, gs), y: snap(start.y, gs) } : start, st.doc, { count: n, direction, gap: g });
    st.add(objs);
    onClose();
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="반복 배치"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            취소
          </Button>
          <Button variant="primary" disabled={!valid} onClick={place} data-testid="repeat-place">
            {valid ? `${n}개 배치` : '배치'}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="시설" htmlFor="repeat-subtype">
          <div className="flex items-center gap-3">
            <ModulePreview def={def} size={40} />
            <Select id="repeat-subtype" value={subtype} onChange={(e) => setSubtype(e.target.value)}>
              {repeatable.map((m) => (
                <option key={m.subtype} value={m.subtype}>
                  {m.label}
                </option>
              ))}
            </Select>
          </div>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="개수" htmlFor="repeat-count" error={valid || count === '' ? null : '1~100 사이'}>
            <Input id="repeat-count" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/[^\d]/g, ''))} />
          </Field>
          <Field label="간격" htmlFor="repeat-gap" hint="격자 1칸 = 20">
            <Input id="repeat-gap" inputMode="numeric" value={gap} onChange={(e) => setGap(e.target.value.replace(/[^\d.]/g, ''))} />
          </Field>
        </div>
        <Field label="방향">
          <Segmented
            value={direction}
            onChange={setDirection}
            options={[
              { value: 'horizontal', label: '가로 방향' },
              { value: 'vertical', label: '세로 방향' },
            ]}
          />
        </Field>
        <p className="text-[12px] leading-relaxed text-mute">화면 가운데에 한 줄로 놓입니다. 배치 후 전체가 선택된 상태라 함께 옮길 수 있고, 각각을 따로 선택해 수정할 수도 있습니다.</p>
      </div>
    </Sheet>
  );
}
