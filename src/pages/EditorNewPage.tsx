/** /editor/new?place=<userPlaceId>|sauna=<saunaId> — choose a place, then create a plan and open the editor. */
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '@/lib/api';
import { useMyAtlas, useMyMutation } from '@/hooks/useAtlas';
import { PlacePicker, resolvePlaceChoice, type PlaceChoice } from '@/components/PlacePicker';
import { Button, ErrorState, Field, Input, LoadingBlock, Notice, PageHeader } from '@/components/ui';
import { ZoneSelect } from '@/components/plan/PlanSheets';

export function EditorNewPage() {
  const { atlas, isLoading, error, refetch } = useMyAtlas();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [choice, setChoice] = useState<PlaceChoice | null>(null);
  const [floor, setFloor] = useState('1F');
  const [zone, setZone] = useState('');
  const [title, setTitle] = useState('');

  useEffect(() => {
    if (!atlas || choice) return;
    const placeId = params.get('place');
    const saunaId = params.get('sauna');
    if (placeId) {
      const s = atlas.byPlaceId.get(placeId);
      if (s) setChoice({ kind: 'place', placeId, name: s.name });
    } else if (saunaId) {
      const s = atlas.summaries.find((x) => x.sauna?.id === saunaId);
      if (s) setChoice({ kind: 'place', placeId: s.place.id, name: s.name });
      else api.getSauna(saunaId).then((row) => row && setChoice({ kind: 'sauna', saunaId, name: row.name }));
    }
  }, [atlas, params, choice]);

  const create = useMyMutation(
    async () => {
      const placeId = await resolvePlaceChoice(choice!);
      const existing = atlas?.data.plans.filter((p) => p.user_place_id === placeId).length ?? 0;
      return api.createPlan({ user_place_id: placeId, floor: floor.trim() || '1F', zone, title: title.trim(), sort_order: existing });
    },
    { onSuccess: (p) => navigate(`/editor/${p.id}`, { replace: true }) },
  );

  if (isLoading) return <LoadingBlock className="h-full" />;
  if (error) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (!atlas) return null;

  return (
    <div className="mx-auto max-w-xl px-5 pb-10 lg:px-8">
      <PageHeader eyebrow="Floor plan" title="탕 설계소 · 새 도면" className="px-0 lg:px-0" />
      <div className="space-y-5">
        <div>
          <p className="mb-1.5 text-[13px] font-medium">사우나</p>
          {choice ? (
            <div className="flex items-center justify-between rounded-md border border-pine bg-pine-soft/50 px-3 py-2.5">
              <span className="text-[15px] font-medium" data-testid="chosen-place">
                {choice.name}
              </span>
              <Button size="sm" variant="ghost" onClick={() => setChoice(null)}>
                변경
              </Button>
            </div>
          ) : (
            <PlacePicker summaries={atlas.summaries} value={choice} onChange={setChoice} returnTo="/editor/new" />
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="층" htmlFor="np-floor">
            <Input id="np-floor" value={floor} maxLength={20} onChange={(e) => setFloor(e.target.value)} placeholder="B1, 1F" />
          </Field>
          <Field label="공간 구분" htmlFor="np-zone">
            <ZoneSelect id="np-zone" value={zone} onChange={setZone} />
          </Field>
        </div>
        <Field label="제목" htmlFor="np-title" optional>
          <Input id="np-title" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder="예: 남탕 1층" />
        </Field>
        <Notice>평면도는 기억을 바탕으로 한 참고용 배치도입니다. 실제 치수와 다를 수 있으며 사진은 사용하지 않습니다. 처음에는 나만 볼 수 있습니다.</Notice>
        <Button variant="primary" className="w-full" disabled={!choice || !floor.trim()} loading={create.isPending} onClick={() => create.mutate(undefined)} data-testid="start-editor">
          편집 시작
        </Button>
      </div>
    </div>
  );
}
