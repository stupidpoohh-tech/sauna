/**
 * 장소별 평점·한줄평.
 * - 평점은 '나의 장소 평점'(user_places.rating) 하나뿐입니다. 평점 공개는 개별 평점을 보여 줄지만 고르며, 평균에는 공개 여부와 관계없이 반영됩니다.
 * - 한줄평은 사용자×목욕탕 1건(150자). 평점 공개·한줄평 공개는 따로 고르며 기본은 비공개입니다.
 * - 완료 방문이 있어야 작성할 수 있고, 서버(DB 트리거)가 다시 검증합니다.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { MY_KEY } from '@/hooks/useAtlas';
import { useAuth } from '@/stores/auth';
import { toast } from '@/stores/toast';
import { formatDotDate } from '@/lib/domain/dates';
import { REVIEW_MAX, type ReviewSort } from '@/lib/social';
import type { PlaceSummary } from '@/lib/domain/places';
import { Button, ConfirmDialog, ErrorState, LoadingBlock, Notice, RatingInput, Select, Textarea } from '@/components/ui';
import { ReportSheet } from '@/components/SharedSheets';
import { ProfileAvatar, PublicScore, RatingMarks } from './bits';

export function invalidateReviewQueries(qc: ReturnType<typeof useQueryClient>, saunaId: string) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: ['reviews', saunaId] }),
    qc.invalidateQueries({ queryKey: ['my-review', saunaId] }),
    qc.invalidateQueries({ queryKey: ['my-reviews'] }),
    qc.invalidateQueries({ queryKey: ['sauna', saunaId] }),
    qc.invalidateQueries({ queryKey: ['saunas'] }),
    qc.invalidateQueries({ queryKey: MY_KEY }),
    qc.invalidateQueries({ queryKey: ['public-profile'] }),
    qc.invalidateQueries({ queryKey: ['discover'] }),
  ]);
}

/** 나의 평점·한줄평 편집. summary는 로그인 사용자의 이 목욕탕 개인 장소(없으면 평가 불가). */
export function MyReviewEditor({ saunaId, summary, onDone, compact }: { saunaId: string | null; summary: PlaceSummary | undefined; onDone?: () => void; compact?: boolean }) {
  const user = useAuth((s) => s.user);
  const qc = useQueryClient();
  const mine = useQuery({ queryKey: ['my-review', saunaId, user?.id], queryFn: () => api.getMyReview(saunaId!), enabled: Boolean(user && saunaId) });
  const privacy = useQuery({ queryKey: ['privacy', user?.id], queryFn: () => api.getPrivacy(), enabled: Boolean(user) });
  const [rating, setRating] = useState<number | null>(summary?.avgRating ?? null);
  const [content, setContent] = useState('');
  const [ratingPublic, setRatingPublic] = useState(false);
  const [reviewPublic, setReviewPublic] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setRating(summary?.avgRating ?? null), [summary?.avgRating]);
  useEffect(() => {
    if (!mine.data) return;
    setContent(mine.data.content ?? '');
    setRatingPublic(mine.data.is_rating_public);
    setReviewPublic(mine.data.is_review_public);
  }, [mine.data]);

  if (!user) return null;
  const visited = (summary?.visitCount ?? 0) > 0;
  if (!summary || !visited)
    return (
      <p className="text-[13px] text-mute" data-testid="review-needs-visit">
        방문 완료 기록이 있는 목욕탕만 평가할 수 있습니다. 한탕 완료를 기록하면 평점과 한줄평을 남길 수 있습니다.
      </p>
    );
  if (mine.isLoading) return <LoadingBlock className="min-h-20" />;
  const existing = mine.data ?? null;
  const tooLong = content.trim().length > REVIEW_MAX && content.trim() !== (existing?.content ?? '');

  const save = async () => {
    setBusy(true);
    setError(null);
    let ratingSaved = false;
    try {
      if (rating !== (summary.avgRating ?? null)) {
        await api.updatePlace(summary.place.id, { rating });
        ratingSaved = true;
      }
      const wantsReview = Boolean(content.trim()) || ratingPublic || reviewPublic;
      if (saunaId && (existing || wantsReview)) {
        await api.saveMyReview(saunaId, { content: content.trim() || null, is_rating_public: ratingPublic, is_review_public: reviewPublic });
      }
      if (saunaId) await invalidateReviewQueries(qc, saunaId);
      else await qc.invalidateQueries({ queryKey: MY_KEY });
      toast.show('평가를 저장했습니다.');
      onDone?.();
    } catch (e) {
      if (ratingSaved && saunaId) await invalidateReviewQueries(qc, saunaId);
      setError(`${ratingSaved ? '나의 평점은 저장했지만 ' : ''}${e instanceof Error ? e.message : '저장하지 못했습니다.'}`);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!existing || !saunaId) return;
    setBusy(true);
    try {
      await api.deleteReview(existing.id);
      setContent('');
      setRatingPublic(false);
      setReviewPublic(false);
      await invalidateReviewQueries(qc, saunaId);
      toast.show('한줄평을 삭제했습니다. 나의 평점은 그대로 남습니다.');
      setConfirmDelete(false);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={compact ? '' : 'review-editor'} data-testid="review-editor">
      <fieldset disabled={busy} className="space-y-3">
        <div>
          <p className="mb-1 text-[13px] font-medium">나의 평점</p>
          <RatingInput value={rating} onChange={setRating} label="나의 장소 평점" />
        </div>
        {saunaId ? (
          <>
            <div>
              <label htmlFor="review-text" className="mb-1 block text-[13px] font-medium">
                한줄평 <span className="font-normal text-mute">(선택)</span>
              </label>
              <Textarea id="review-text" value={content} onChange={(e) => setContent(e.target.value)} maxLength={Math.max(REVIEW_MAX, existing?.content?.length ?? 0)} placeholder="이 목욕탕을 한 줄로 남겨 보세요." rows={2} data-testid="review-text" />
              <p className={`mt-1 text-right text-[11px] num ${tooLong ? 'text-danger' : 'text-mute'}`}>
                {content.trim().length}/{REVIEW_MAX}
              </p>
            </div>
            <div className="space-y-1">
              <label className="review-toggle">
                <input type="checkbox" checked={ratingPublic} onChange={(e) => setRatingPublic(e.target.checked)} data-testid="rating-public" />
                <span>평점 공개 · 목욕탕 한줄평 탭에 내 평점이 보입니다. 공개하지 않아도 평균 평점에는 반영됩니다(누구의 평점인지는 보이지 않음).</span>
              </label>
              <label className="review-toggle">
                <input type="checkbox" checked={reviewPublic} onChange={(e) => setReviewPublic(e.target.checked)} data-testid="review-public" />
                <span>한줄평 공개 · 닉네임과 함께 다른 한탕주의자에게 보입니다.</span>
              </label>
            </div>
            {(ratingPublic || reviewPublic) && privacy.data && !privacy.data.is_public && (
              <p className="text-[12px] text-mute">공개 프로필이 꺼져 있어 닉네임과 프로필 그림만 보이고 프로필 링크는 생기지 않습니다.</p>
            )}
            {(ratingPublic || reviewPublic) && summary.place.hidden_from_profile && (
              <p className="text-[12px] text-mute">이 장소는 공개 프로필에서 숨겨 두었지만, 공개한 평가는 목욕탕 상세 화면에 보입니다. 장소를 드러내고 싶지 않다면 공개를 끄세요.</p>
            )}
            {existing?.status === 'hidden' && <Notice tone="warn">운영 정책에 따라 이 평가는 공개가 제한되어 있습니다. 내용을 고쳐도 공개되지 않습니다.</Notice>}
          </>
        ) : (
          <p className="text-[12px] text-mute">위치가 확인되지 않은 개인 장소라 한줄평은 남길 수 없습니다. 위치를 확인하면 공개 평가를 쓸 수 있습니다.</p>
        )}
        {error && (
          <div data-testid="review-error">
            <Notice tone="error">{error}</Notice>
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {existing && (
            <Button variant="ghost" onClick={() => setConfirmDelete(true)}>
              한줄평 삭제
            </Button>
          )}
          {onDone && (
            <Button variant="ghost" onClick={onDone}>
              닫기
            </Button>
          )}
          <Button variant="primary" loading={busy} disabled={tooLong} onClick={save} data-testid="review-save">
            저장
          </Button>
        </div>
      </fieldset>
      <ConfirmDialog open={confirmDelete} onClose={() => setConfirmDelete(false)} title="한줄평을 삭제할까요?" body="이 장소의 내 평가(평점 공개·한줄평)가 내려가고 평균 평점에서도 빠집니다. 나의 장소 평점은 남습니다." confirmLabel="삭제" danger loading={busy} onConfirm={remove} />
    </div>
  );
}

const SORT_LABEL: Record<ReviewSort, string> = { latest: '최신순', rating_high: '평점 높은 순', rating_low: '평점 낮은 순' };

export function SaunaReviews({ saunaId, avg, count, summary }: { saunaId: string; avg: number | null | undefined; count: number; summary: PlaceSummary | undefined }) {
  const user = useAuth((s) => s.user);
  const [sort, setSort] = useState<ReviewSort>('latest');
  const [editing, setEditing] = useState(false);
  const [reportId, setReportId] = useState<string | null>(null);
  const list = useInfiniteQuery({
    queryKey: ['reviews', saunaId, sort, user?.id],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api.listSaunaReviews(saunaId, sort, pageParam, pageParam === 0 ? 5 : 10),
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, p) => n + p.items.length, 0);
      return loaded < last.total && last.items.length > 0 ? loaded : undefined;
    },
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const total = list.data?.pages[0]?.total ?? 0;
  const mine = useQuery({ queryKey: ['my-review', saunaId, user?.id], queryFn: () => api.getMyReview(saunaId), enabled: Boolean(user) });

  return (
    <section className="place-reviews" data-testid="sauna-reviews">
      <div className="review-summary">
        {avg != null && count > 0 ? (
          <>
            <strong className="num">{avg.toFixed(1)}</strong>
            <div>
              <PublicScore avg={avg} count={count} />
              <p className="text-[12px] text-mute">방문이 확인된 {count.toLocaleString('ko-KR')}명의 평균 · 사용자당 1건 · 평점 비공개 포함</p>
            </div>
          </>
        ) : (
          <p className="text-[13px] text-mute">아직 공개된 평점이 없습니다.</p>
        )}
      </div>
      {user &&
        (editing ? (
          <MyReviewEditor saunaId={saunaId} summary={summary} onDone={() => setEditing(false)} />
        ) : (
          <div className="mb-4 flex items-center justify-between gap-3">
            <p className="text-[13px] text-mute">{mine.data ? (mine.data.is_review_public || mine.data.is_rating_public ? '내 평가를 공개 중입니다.' : '내 평가는 비공개입니다.') : '내 평점과 한줄평을 남겨 보세요.'}</p>
            <Button size="sm" onClick={() => setEditing(true)} data-testid="review-open">
              {mine.data ? '내 평가 수정' : '평가 남기기'}
            </Button>
          </div>
        ))}
      <div className="mb-1 flex items-center justify-between">
        <h2 className="text-[15px] font-semibold">한탕주의자들의 한줄평 {total > 0 && <span className="text-mute num">{total}</span>}</h2>
        <Select value={sort} onChange={(e) => setSort(e.target.value as ReviewSort)} aria-label="한줄평 정렬" className="h-9 w-auto">
          {(Object.keys(SORT_LABEL) as ReviewSort[]).map((k) => (
            <option key={k} value={k}>
              {SORT_LABEL[k]}
            </option>
          ))}
        </Select>
      </div>
      {list.isLoading ? (
        <LoadingBlock className="min-h-20" />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : items.length === 0 ? (
        <p className="py-6 text-[13px] text-mute">아직 공개된 한줄평이 없습니다.</p>
      ) : (
        <ul className="review-list" data-testid="review-list">
          {items.map((r) => {
            const author = (
              <>
                <ProfileAvatar avatarKey={r.author_avatar} size={38} />
              </>
            );
            return (
              <li key={r.id} data-testid="review-item">
                {r.author_username ? (
                  <Link to={`/users/${r.author_username}`} aria-label={`${r.author_name} 공개 프로필`}>
                    {author}
                  </Link>
                ) : (
                  author
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    {r.author_username ? (
                      <Link to={`/users/${r.author_username}`} className="review-author" data-testid="review-author-link">
                        {r.author_name}
                      </Link>
                    ) : (
                      <span className="review-author">{r.author_name}</span>
                    )}
                    {r.author_collected != null && <span className="review-meta num">발견한 탕 {r.author_collected}</span>}
                    {r.is_mine && <span className="explorer-badge">나</span>}
                  </div>
                  <div className="mt-0.5 flex items-center gap-2">
                    <RatingMarks value={r.rating} size={15} />
                    <span className="review-meta num">
                      {r.updated_at.slice(0, 10) !== r.created_at.slice(0, 10) ? `${formatDotDate(r.updated_at)} 수정` : `${formatDotDate(r.created_at)} 작성`}
                    </span>
                  </div>
                  {r.content && <p className="review-body">{r.content}</p>}
                </div>
                {user && !r.is_mine && (
                  <button type="button" className="h-8 shrink-0 self-start text-[12px] text-mute hover:text-ink" onClick={() => setReportId(r.id)}>
                    신고
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {list.hasNextPage && (
        <div className="mt-2 flex justify-center">
          <Button size="sm" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
            한줄평 더 보기
          </Button>
        </div>
      )}
      <p className="mt-4 text-[11px] text-mute">작성·수정 날짜는 실제 방문 날짜와 다릅니다. 방문 날짜는 공개되지 않습니다.</p>
      {reportId && <ReportSheet open onClose={() => setReportId(null)} target="review" targetId={reportId} title="한줄평 신고" />}
    </section>
  );
}
