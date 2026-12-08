import { useState } from 'react';
import { useMyMutation } from '@/hooks/useAtlas';
import { api } from '@/lib/api';
import type { PlaceSummary } from '@/lib/domain/places';
import { CATEGORIES, CATEGORY_LABEL, type Category } from '@/lib/types';
import { Button, Field, Input, Select, Sheet, Textarea } from '@/components/ui';
export function EditPlaceSheet({ open, onClose, s }: { open: boolean; onClose: () => void; s: PlaceSummary }) {
  const [name, setName] = useState(s.place.custom_name ?? '');
  const [category, setCategory] = useState<Category | ''>(s.place.custom_category ?? '');
  const [note, setNote] = useState(s.place.personal_note ?? '');
  const save = useMyMutation(() => api.updatePlace(s.place.id, { custom_name: name.trim() || (s.sauna ? null : s.place.custom_name), custom_category: category || null, personal_note: note.trim() || null }), {
    success: '저장했습니다.',
    onSuccess: onClose,
  });
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="개인 정보 편집"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            취소
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={!s.sauna && !name.trim()} onClick={() => save.mutate(undefined)}>
            저장
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {!s.sauna && (
          <>
            <Field label="장소 이름" htmlFor="ep-name">
              <Input id="ep-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="시설 유형" htmlFor="ep-cat" optional>
              <Select id="ep-cat" value={category} onChange={(e) => setCategory(e.target.value as Category | '')}>
                <option value="">미지정</option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABEL[c]}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        )}
        <Field label="개인 메모" htmlFor="ep-note" optional hint="나만 볼 수 있습니다.">
          <Textarea id="ep-note" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}
