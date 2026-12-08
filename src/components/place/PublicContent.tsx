import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Heart } from 'lucide-react';
import { api } from '@/lib/api';
import type { Publication } from '@/lib/types';
import { formatDotDate } from '@/lib/domain/dates';
import { facilityTypesIncluded } from '@/lib/floorplan/ops';
import { zoneGender, zoneLabel } from '@/lib/floorplan/types';
import { CATEGORY_GROUPS } from '@/lib/floorplan/modules';
import { PlanThumb } from '@/components/plan/PlanSvg';
import { ReportSheet } from '@/components/SharedSheets';
import { Button, ErrorState, LoadingBlock, Notice, RatingDisplay, RatingInput, SectionTitle, Textarea } from '@/components/ui';
import { useAuth } from '@/stores/auth';
import { toast } from '@/stores/toast';
const GENDER_LABEL = { female: '여성탕', male: '남성탕', shared: '공용' } as const;

export function PublicationCard({ p, compact }: { p: Publication; compact?: boolean }) {
  const types = facilityTypesIncluded(p.public_canvas_data.objects);
  const gender = zoneGender(p.zone);
  return (
    <Link to={`/explore/plans/${p.id}`} className="group block" data-testid="publication-card">
      <PlanThumb plan={p.public_canvas_data} className="aspect-[5/4] overflow-hidden rounded-md border border-line group-hover:border-line-strong" title={p.title} />
      <div className="mt-2">
        <p className="truncate text-[14px] font-medium">{p.title || '제목 없음'}</p>
        <p className="mt-0.5 truncate text-[12px] text-mute">
          {[p.floor, zoneLabel(p.zone)].filter(Boolean).join(' · ')}
          {gender && zoneLabel(p.zone) !== GENDER_LABEL[gender] && ` · ${GENDER_LABEL[gender]}`} · {p.author?.display_name ?? '알 수 없음'}
        </p>
        {!compact && (
          <>
            <p className="mt-0.5 text-[12px] text-mute num">
              작성 {formatDotDate(p.created_at)} · 수정 {formatDotDate(p.published_at)}
              {p.last_verified_at && ` · 방문 확인 ${formatDotDate(p.last_verified_at)}`}
            </p>
            <div className="mt-1 flex items-center justify-between text-[12px] text-mute">
              <span className="truncate">{types.map((t) => CATEGORY_GROUPS.find((g) => g.type === t)?.label).filter(Boolean).join(' · ')}</span>
              <span className="inline-flex shrink-0 items-center gap-1 num">
                <Heart className="size-3.5" /> {p.like_count}
              </span>
            </div>
          </>
        )}
      </div>
    </Link>
  );
}

export function Reviews({ saunaId }: { saunaId: string }) {
  const user = useAuth((s) => s.user);
  const qc = useQueryClient();
  const reviews = useQuery({ queryKey: ['reviews', saunaId], queryFn: () => api.listReviews(saunaId) });
  const mine = useMemo(() => reviews.data?.find((r) => r.user_id === user?.id) ?? null, [reviews.data, user]);
  const [editing, setEditing] = useState(false);
  const [rating, setRating] = useState<number | null>(null);
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);
  const [reportId, setReportId] = useState<string | null>(null);

  const startEdit = () => {
    setRating(mine?.rating ?? null);
    setContent(mine?.content ?? '');
    setEditing(true);
  };
  const save = async () => {
    if (!rating) return;
    setBusy(true);
    try {
      await api.upsertReview(saunaId, rating, content.trim() || null);
      await Promise.all([qc.invalidateQueries({ queryKey: ['reviews', saunaId] }), qc.invalidateQueries({ queryKey: ['sauna', saunaId] })]);
      setEditing(false);
      toast.show('공개 평가를 저장했습니다.');
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!mine) return;
    try {
      await api.deleteReview(mine.id);
      await Promise.all([qc.invalidateQueries({ queryKey: ['reviews', saunaId] }), qc.invalidateQueries({ queryKey: ['sauna', saunaId] })]);
      toast.show('평가를 삭제했습니다.');
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <section className="place-reviews">
      <SectionTitle action={user && !editing && <Button size="sm" onClick={startEdit}>{mine ? '내 평가 수정' : '평가 남기기'}</Button>}>한탕주의자들의 한줄평</SectionTitle>
      {editing && (
        <div className="mb-4 space-y-3 rounded-md border border-line bg-surface p-4">
          <Notice>공개 평가는 다른 사용자에게 닉네임과 함께 보입니다. 나만의 장소 평점과는 별개입니다.</Notice>
          <RatingInput value={rating} onChange={setRating} label="공개 평점" />
          <Textarea value={content} onChange={(e) => setContent(e.target.value)} maxLength={Math.max(150, mine?.content?.length ?? 0)} placeholder="이 목욕탕에 대한 한줄평 (150자 이내)" />
          <div className="flex justify-end gap-2">
            {mine && (
              <Button variant="ghost" onClick={remove}>
                삭제
              </Button>
            )}
            <Button variant="ghost" onClick={() => setEditing(false)}>
              취소
            </Button>
            <Button variant="primary" disabled={!rating} loading={busy} onClick={save}>
              저장
            </Button>
          </div>
        </div>
      )}
      {reviews.isLoading ? (
        <LoadingBlock className="min-h-20" />
      ) : reviews.error ? (<ErrorState error={reviews.error} onRetry={() => reviews.refetch()} />) : (reviews.data?.length ?? 0) === 0 ? (
        <p className="text-[13px] text-mute">아직 공개 평가가 없습니다.</p>
      ) : (
        <ul className="divide-y divide-line">
          {reviews.data!.map((r) => (
            <li key={r.id} className="py-3">
              <div className="flex items-center gap-2 text-[13px]">
                <RatingDisplay value={r.rating} />
                <span className="font-medium">{r.author?.display_name}</span>
                <span className="text-mute num">{formatDotDate(r.created_at)}</span>
                {user && r.user_id !== user.id && (
                  <button type="button" className="ml-auto text-[12px] text-mute hover:text-ink" onClick={() => setReportId(r.id)}>
                    신고
                  </button>
                )}
              </div>
              {r.content && <p className="mt-1 text-[14px] leading-relaxed whitespace-pre-line">{r.content}</p>}
            </li>
          ))}
        </ul>
      )}
      {reportId && <ReportSheet open onClose={() => setReportId(null)} target="review" targetId={reportId} title="평가 신고" />}
    </section>
  );
}
