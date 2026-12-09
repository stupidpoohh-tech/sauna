import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Copy, Flag, Heart } from 'lucide-react';
import { api } from '@/lib/api';
import { formatDotDate } from '@/lib/domain/dates';
import { facilitySummary } from '@/lib/floorplan/ops';
import { zoneLabel } from '@/lib/floorplan/types';
import { getModule } from '@/lib/floorplan/modules';
import { PlanDisclaimer, PlanViewer } from '@/components/plan/PlanViewer';
import { PlanSvg } from '@/components/plan/PlanSvg';
import { ReportSheet } from '@/components/SharedSheets';
import { Button, EmptyState, ErrorState, IconButton, LoadingBlock, Select } from '@/components/ui';
import { useAuth } from '@/stores/auth';
import { toast } from '@/stores/toast';
import { useMyMutation } from '@/hooks/useAtlas';
import { cn } from '@/lib/cn';

export function PublicationPage() {
  const { publicationId = '' } = useParams();
  const navigate = useNavigate();
  const user = useAuth((s) => s.user);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['pub', publicationId], queryFn: () => api.getPublication(publicationId) });
  const liked = useQuery({ queryKey: ['likes', publicationId, user?.id], queryFn: () => api.myLikedPublicationIds([publicationId]), enabled: Boolean(user) });
  const [reportOpen, setReportOpen] = useState(false);
  const [likeBusy, setLikeBusy] = useState(false);

  const clone = useMyMutation(() => api.clonePublication(publicationId), {
    success: '내 평면도로 복제했습니다. 자유롭게 수정할 수 있습니다.',
    onSuccess: (planId) => navigate(`/editor/${planId}`),
  });

  if (q.isLoading) return <LoadingBlock className="h-full" />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const p = q.data;
  if (!p || (p.status !== 'published' && p.author_id !== user?.id))
    return <EmptyState title="공개 평면도를 찾을 수 없습니다" body="작성자가 공개를 취소했거나 비공개 처리된 평면도입니다." action={<Button onClick={() => navigate('/')}>홈으로</Button>} />;

  const isLiked = liked.data?.has(p.id) ?? false;
  const facilities = facilitySummary(p.public_canvas_data.objects);
  const described = p.public_canvas_data.objects.filter((o) => o.description);
  const requireLogin = () => navigate(`/auth/login?next=${encodeURIComponent(`/explore/plans/${p.id}`)}`);

  const toggleLike = async () => {
    if (!user) return requireLogin();
    setLikeBusy(true);
    try {
      await api.setLike(p.id, !isLiked);
      await Promise.all([qc.invalidateQueries({ queryKey: ['pub', p.id] }), qc.invalidateQueries({ queryKey: ['likes', p.id] }), qc.invalidateQueries({ queryKey: ['pubs'] })]);
    } catch (e) {
      toast.error(e);
    } finally {
      setLikeBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl pb-10">
      <div className="px-3 pt-3 lg:px-6">
        <IconButton label="뒤로" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate(`/explore/saunas/${p.sauna_id}?tab=plans`))}>
          <ArrowLeft className="size-5" />
        </IconButton>
      </div>
      <div className="grid gap-6 px-5 lg:grid-cols-[1fr_320px] lg:px-8">
        <div>
          <PlanViewer plan={p.public_canvas_data} className="aspect-[5/4] rounded-md border border-line" title={p.title} />
          <PlanDisclaimer className="mt-2" />
        </div>
        <div>
          <p className="mb-3 rounded-md bg-pine-soft/60 p-3 text-[12px] leading-relaxed" data-testid="legacy-publication-note">
            이전 방식으로 공개된 도면입니다. 지금은 층마다 공동 도면 1개를 함께 고칩니다.{' '}
            <Link to={`/explore/saunas/${p.sauna_id}?tab=plans`} className="font-medium underline">
              이 장소의 공동 도면 보기
            </Link>
          </p>
          {p.status !== 'published' && <p className="mb-2 text-[12px] text-danger">{p.status === 'hidden' ? '관리자가 비공개 처리한 평면도입니다.' : '공개 취소된 평면도입니다. 작성자에게만 보입니다.'}</p>}
          <Link to={`/explore/saunas/${p.sauna_id}?tab=plans`} className="eyebrow hover:text-ink">
            {p.sauna?.name ?? '사우나'}
          </Link>
          <h1 className="mt-1 text-[22px] font-semibold tracking-tight">{p.title || '제목 없음'}</h1>
          <p className="mt-1 text-[13px] text-mute">
            {[p.floor, zoneLabel(p.zone)].filter(Boolean).join(' · ')} · {p.author?.display_name}
          </p>
          <dl className="mt-3 grid grid-cols-[88px_1fr] gap-y-1 text-[13px] num">
            <dt className="text-mute">작성일</dt>
            <dd>{formatDotDate(p.created_at)}</dd>
            <dt className="text-mute">최근 수정</dt>
            <dd>
              {formatDotDate(p.published_at)} · 버전 {p.version}
            </dd>
            <dt className="text-mute">방문 확인</dt>
            <dd>{p.last_verified_at ? formatDotDate(p.last_verified_at) : '—'}</dd>
          </dl>
          {p.source_author_name && <p className="mt-2 text-[12px] text-mute">{p.source_author_name}님의 공개 평면도를 바탕으로 수정한 평면도입니다.</p>}
          {p.public_description && <p className="mt-4 text-[14px] leading-relaxed whitespace-pre-line">{p.public_description}</p>}

          <div className="mt-5 flex gap-2">
            <Button onClick={toggleLike} loading={likeBusy} aria-pressed={isLiked} className={cn(isLiked && 'border-pine text-pine-deep')} data-testid="like-button">
              <Heart className={cn('size-4', isLiked && 'fill-pine text-pine')} /> 도움이 됐어요 <span className="num">{p.like_count}</span>
            </Button>
            <Button variant="primary" onClick={() => (user ? clone.mutate(undefined) : requireLogin())} loading={clone.isPending} data-testid="clone-button">
              <Copy className="size-4" /> 내 평면도로 복제
            </Button>
          </div>

          {facilities.length > 0 && (
            <div className="mt-6">
              <p className="eyebrow mb-2">시설 구성</p>
              <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-[13px]">
                {facilities.map((f) => (
                  <li key={f.key} className="flex justify-between">
                    <span>{f.label}</span>
                    <span className="num text-mute">{f.count}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {described.length > 0 && (
            <div className="mt-6">
              <p className="eyebrow mb-2">시설 설명</p>
              <ul className="space-y-1.5 text-[13px]">
                {described.map((o) => (
                  <li key={o.id}>
                    <span className="font-medium">{o.label || getModule(o.subtype).label}</span>
                    {o.temperature != null && <span className="text-mute num"> · {o.temperature}°</span>}
                    <span className="text-mute"> — {o.description}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {user?.id !== p.author_id && (
            <button type="button" onClick={() => (user ? setReportOpen(true) : requireLogin())} className="mt-6 inline-flex items-center gap-1 text-[12px] text-mute hover:text-ink">
              <Flag className="size-3.5" /> 이 평면도 신고
            </button>
          )}
        </div>
      </div>
      {user && <ReportSheet open={reportOpen} onClose={() => setReportOpen(false)} target="publication" targetId={p.id} title="평면도 신고" />}
    </div>
  );
}

export function ComparePage() {
  const { saunaId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const pubs = useQuery({ queryKey: ['pubs', saunaId, 'latest'], queryFn: () => api.listPublications(saunaId, 'latest') });
  const sauna = useQuery({ queryKey: ['sauna', saunaId], queryFn: () => api.getSauna(saunaId) });
  if (pubs.isLoading) return <LoadingBlock className="h-full" />;
  if (pubs.error) return <ErrorState error={pubs.error} onRetry={() => pubs.refetch()} />;
  const list = pubs.data ?? [];
  const a = list.find((p) => p.id === params.get('a')) ?? list[0];
  const b = list.find((p) => p.id === params.get('b')) ?? list[1];
  const set = (k: 'a' | 'b', v: string) => {
    const n = new URLSearchParams(params);
    n.set(k, v);
    setParams(n, { replace: true });
  };
  return (
    <div className="mx-auto max-w-6xl px-5 pt-4 pb-10 lg:px-8">
      <IconButton label="뒤로" onClick={() => navigate(`/explore/saunas/${saunaId}`)} className="-ml-2">
        <ArrowLeft className="size-5" />
      </IconButton>
      <h1 className="mt-1 text-[22px] font-semibold">{sauna.data?.name} · 평면도 비교</h1>
      <PlanDisclaimer className="mt-1" />
      {list.length < 2 ? (
        <EmptyState title="비교할 평면도가 2개 이상 필요합니다" />
      ) : (
        <div className="mt-5 grid gap-6 md:grid-cols-2">
          {([['a', a], ['b', b]] as const).map(([k, p]) => (
            <div key={k}>
              <Select value={p?.id} onChange={(e) => set(k, e.target.value)} aria-label={`비교 대상 ${k.toUpperCase()}`}>
                {list.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.title || '제목 없음'} · {x.author?.display_name} · {formatDotDate(x.published_at)}
                  </option>
                ))}
              </Select>
              {p && (
                <>
                  <div className="mt-3 aspect-[5/4] overflow-hidden rounded-md border border-line bg-[#ffffff]">
                    <PlanSvg plan={p.public_canvas_data} />
                  </div>
                  <p className="mt-2 text-[12px] text-mute">{facilitySummary(p.public_canvas_data.objects).map((f) => `${f.label} ${f.count}`).join(' · ') || '시설 없음'}</p>
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
