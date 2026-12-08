import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { sanitizeForPublic } from '@/lib/floorplan/migrate';
import { facilitySummary } from '@/lib/floorplan/ops';
import { zoneLabel } from '@/lib/floorplan/types';
import type { FloorPlan, Publication } from '@/lib/types';
import type { PlaceSummary } from '@/lib/domain/places';
import { Button, Field, Input, Notice, Sheet, Textarea } from '@/components/ui';
import { toast } from '@/stores/toast';
import { MY_KEY } from '@/hooks/useAtlas';
import { PlanSvg } from './PlanSvg';
import { getModule } from '@/lib/floorplan/modules';

export function PublishSheet({
  open,
  onClose,
  plan,
  place,
  publication,
  beforePublish,
}: {
  open: boolean;
  onClose: () => void;
  plan: FloorPlan;
  place: PlaceSummary | undefined;
  publication: Publication | null | undefined;
  /** e.g. flush the editor's pending save; return false to abort */
  beforePublish?: () => Promise<boolean>;
}) {
  const qc = useQueryClient();
  const profile = useQuery({ queryKey: ['profile'], queryFn: () => api.getMyProfile(), enabled: open });
  const defaultTitle = plan.title || [place?.name, plan.floor, zoneLabel(plan.zone)].filter(Boolean).join(' ');
  const [title, setTitle] = useState(publication?.title ?? defaultTitle);
  const [description, setDescription] = useState(publication?.public_description ?? plan.description ?? '');
  const [verified, setVerified] = useState<string>(publication?.last_verified_at ?? '');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTitle(publication?.title ?? defaultTitle);
    setDescription(publication?.public_description ?? plan.description ?? '');
    setVerified(publication?.last_verified_at ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const snapshot = useMemo(() => sanitizeForPublic(plan.canvas_data), [plan.canvas_data]);
  const described = snapshot.objects.filter((o) => o.description);
  const facilities = facilitySummary(snapshot.objects);
  const linked = Boolean(place?.sauna);
  const isUpdate = publication?.status === 'published';
  const hidden = publication?.status === 'hidden';

  const submit = async () => {
    setBusy(true);
    try {
      if (beforePublish && !(await beforePublish())) {
        toast.error(new Error('평면도를 먼저 저장해야 공개할 수 있습니다.'));
        return;
      }
      await api.publishPlan(plan.id, title, description || null, verified || null);
      await Promise.all([qc.invalidateQueries({ queryKey: ['myPubs'] }), qc.invalidateQueries({ queryKey: ['pubs'] }), qc.invalidateQueries({ queryKey: MY_KEY })]);
      toast.show(isUpdate ? '공개본을 최신 버전으로 업데이트했습니다.' : '평면도를 공개했습니다.');
      onClose();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="lg"
      title={isUpdate ? '공개본 업데이트' : '평면도 공개하기'}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            취소
          </Button>
          <Button variant="primary" onClick={submit} loading={busy} disabled={!linked || hidden || plan.canvas_data.objects.length === 0} data-testid="confirm-publish">
            {isUpdate ? '최신 버전 게시' : '공개하기'}
          </Button>
        </div>
      }
    >
      {!linked ? (
        <Notice tone="warn">
          이 장소는 아직 위치가 확정되지 않아 공개할 수 없습니다.{' '}
          {place && (
            <Link to={`/saunas/new?place=${place.place.id}`} className="font-medium underline">
              위치 확인하기
            </Link>
          )}
        </Notice>
      ) : hidden ? (
        <Notice tone="error">관리자가 비공개 처리한 평면도입니다. 다시 공개할 수 없습니다.</Notice>
      ) : null}

      <div className="mt-1 grid gap-5 sm:grid-cols-[1fr_1.1fr]">
        <div>
          <p className="eyebrow mb-2">공개될 도면 미리보기</p>
          <div className="aspect-[5/4] overflow-hidden rounded-md border border-line bg-[#ffffff]">
            <PlanSvg plan={snapshot} />
          </div>
          {facilities.length > 0 && <p className="mt-2 text-[12px] leading-relaxed text-mute">{facilities.map((f) => `${f.label} ${f.count}`).join(' · ')}</p>}
        </div>
        <div className="space-y-4">
          <Field label="공개 평면도 제목" htmlFor="pub-title">
            <Input id="pub-title" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <dl className="grid grid-cols-[88px_1fr] gap-y-1.5 text-[13px]">
            <dt className="text-mute">작성자</dt>
            <dd>{profile.data?.display_name ?? '—'}</dd>
            <dt className="text-mute">사우나</dt>
            <dd>{place?.name ?? '—'}</dd>
            <dt className="text-mute">층 · 공간</dt>
            <dd>{[plan.floor, zoneLabel(plan.zone)].filter(Boolean).join(' · ')}</dd>
            {plan.source_author_name && (
              <>
                <dt className="text-mute">출처</dt>
                <dd>{plan.source_author_name}님의 평면도를 바탕으로 함</dd>
              </>
            )}
          </dl>
          <Field label="설명" htmlFor="pub-desc" optional>
            <Textarea id="pub-desc" value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} placeholder="공간 구성이나 동선에 대한 설명" />
          </Field>
          <Field label="최근 방문 확인일" htmlFor="pub-verified" optional hint="입력하면 공개됩니다. 개인 방문 기록은 자동으로 공개되지 않습니다.">
            <Input id="pub-verified" type="date" value={verified} onChange={(e) => setVerified(e.target.value)} />
            {!verified && place?.lastVisit && (
              <button type="button" className="mt-1.5 text-[12px] text-pine" onClick={() => setVerified(place.lastVisit!)}>
                내 최근 방문일({place.lastVisit.replace(/-/g, '.')}) 넣기
              </button>
            )}
          </Field>
        </div>
      </div>

      {described.length > 0 && (
        <div className="mt-5">
          <p className="eyebrow mb-2">함께 공개되는 시설 설명</p>
          <ul className="space-y-1 text-[13px]">
            {described.map((o) => (
              <li key={o.id}>
                <span className="font-medium">{o.label || getModule(o.subtype).label}</span> <span className="text-mute">— {o.description}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-5 grid gap-3 text-[13px] leading-relaxed sm:grid-cols-2">
        <div className="rounded-md bg-pine-soft/60 p-3">
          <p className="mb-1 font-medium text-pine-deep">공개되는 정보</p>
          <p className="text-ink/80">평면도 배치, 시설 이름·형태·온도, 시설 설명, 제목·설명, 닉네임, 층·공간 구분, 최근 방문 확인일</p>
        </div>
        <div className="rounded-md border border-line p-3">
          <p className="mb-1 font-medium">공개되지 않는 정보</p>
          <p className="text-mute">방문 날짜 목록, 방문 횟수, 개인 메모, 결제 금액, 시설별 개인 만족도·메모, 이메일과 로그인 정보</p>
        </div>
      </div>
      <Notice tone="warn" className="mt-3">
        다른 이용자의 개인정보, 사물함 비밀번호, CCTV·출입 보안 설비의 세부 정보는 적지 마세요. 공개 평면도는 사용자가 기억을 바탕으로 만든 것으로, 실제 시설 구조와 다를 수 있다는 안내가 함께 표시됩니다.
      </Notice>
      {isUpdate && <p className="mt-3 text-[12px] text-mute">현재 공개본은 버전 {publication!.version}입니다. 개인 원본을 수정해도 공개본은 자동으로 바뀌지 않으며, 지금 게시해야 반영됩니다.</p>}
    </Sheet>
  );
}
