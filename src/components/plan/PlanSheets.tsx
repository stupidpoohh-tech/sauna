import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '@/lib/api';
import { useMyMutation } from '@/hooks/useAtlas';
import { ZONE_PRESETS } from '@/lib/floorplan/types';
import { Button, Field, Input, Notice, Select, Sheet } from '@/components/ui';

export function ZoneSelect({ value, onChange, id }: { value: string; onChange: (v: string) => void; id: string }) {
  const isPreset = value === '' || ZONE_PRESETS.some((z) => z.value === value);
  const [custom, setCustom] = useState(!isPreset);
  return (
    <div className="space-y-2">
      <Select
        id={id}
        value={custom ? '__custom' : value}
        onChange={(e) => {
          if (e.target.value === '__custom') {
            setCustom(true);
            onChange('');
          } else {
            setCustom(false);
            onChange(e.target.value);
          }
        }}
      >
        <option value="">구분 없음</option>
        {ZONE_PRESETS.map((z) => (
          <option key={z.value} value={z.value}>
            {z.label}
          </option>
        ))}
        <option value="__custom">직접 입력</option>
      </Select>
      {custom && <Input value={value} maxLength={40} onChange={(e) => onChange(e.target.value)} placeholder="예: 가족탕, 키즈존" aria-label="공간 이름" />}
    </div>
  );
}

export function NewFloorSheet({ open, onClose, placeId, beforeCreate, order }: { open: boolean; onClose: () => void; placeId: string; beforeCreate?: () => Promise<boolean>; order: number }) {
  const navigate = useNavigate();
  const [floor, setFloor] = useState('1F');
  const [zone, setZone] = useState('');
  const [title, setTitle] = useState('');
  const create = useMyMutation(
    async () => {
      if (beforeCreate && !(await beforeCreate())) throw new Error('현재 평면도를 저장하지 못했습니다.');
      return api.createPlan({ user_place_id: placeId, floor: floor.trim() || '1F', zone, title: title.trim(), sort_order: order });
    },
    { onSuccess: (p) => (onClose(), navigate(`/editor/${p.id}`)) },
  );
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="새 층·공간 평면도"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            취소
          </Button>
          <Button variant="primary" loading={create.isPending} disabled={!floor.trim()} onClick={() => create.mutate(undefined)} data-testid="create-floor">
            만들기
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="층" htmlFor="nf-floor">
            <Input id="nf-floor" value={floor} maxLength={20} onChange={(e) => setFloor(e.target.value)} placeholder="B1, 1F" />
          </Field>
          <Field label="공간 구분" htmlFor="nf-zone">
            <ZoneSelect id="nf-zone" value={zone} onChange={setZone} />
          </Field>
        </div>
        <Field label="제목" htmlFor="nf-title" optional>
          <Input id="nf-title" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Notice>층마다 따로 만들고 저장합니다. 모든 층을 채우지 않아도 됩니다.</Notice>
      </div>
    </Sheet>
  );
}

