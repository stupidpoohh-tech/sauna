import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, CalendarClock, Check, ChevronDown, SquareDashed } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useMyAtlas, useMyMutation } from '@/hooks/useAtlas';
import { visitOrdinals } from '@/lib/domain/places';
import { isValidISODate } from '@/lib/domain/dates';
import { PlacePicker, resolvePlaceChoice, type PlaceChoice } from '@/components/PlacePicker';
import { Button, ButtonLink, ConfirmDialog, ErrorState, Field, IconButton, Input, LoadingBlock, Notice, Segmented, Textarea } from '@/components/ui';
import type { Visit } from '@/lib/types';
import { MyReviewEditor } from '@/components/social/Reviews';

interface FormState {
  date: string;
  time: string;
  rating: number | null;
  amount: string;
  companion: '' | 'alone' | 'together';
  memo: string;
}

export function VisitFormPage() {
  const { visitId } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { atlas, isLoading, error, refetch } = useMyAtlas();
  const editing = atlas?.data.visits.find((v) => v.id === visitId) ?? null;

  const preSauna = params.get('sauna');
  const prePlace = params.get('place');
  const sauna = useQuery({ queryKey: ['sauna', preSauna], queryFn: () => api.getSauna(preSauna!), enabled: Boolean(preSauna) });

  const [choice, setChoice] = useState<PlaceChoice | null>(null);
  const [form, setForm] = useState<FormState>({ date: params.get('date') ?? '', time: '', rating: null, amount: '', companion: '', memo: '' });
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [saved, setSaved] = useState<{ placeId: string; kind: 'visit' | 'planned'; ordinal?: number } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const today = atlas?.today ?? '';

  // initialise
  useEffect(() => {
    if (!atlas) return;
    if (!form.date) setForm((f) => ({ ...f, date: today }));
    if (editing) {
      const s = atlas.byPlaceId.get(editing.user_place_id);
      setChoice({ kind: 'place', placeId: editing.user_place_id, name: s?.name ?? '' });
      setForm({
        date: editing.visit_date,
        time: editing.visit_time?.slice(0, 5) ?? '',
        rating: editing.rating,
        amount: editing.amount != null ? String(editing.amount) : '',
        companion: editing.companion ?? '',
        memo: editing.memo ?? '',
      });
      if (editing.rating || editing.amount != null || editing.memo || editing.companion || editing.visit_time) setDetailsOpen(true);
    } else if (prePlace) {
      const s = atlas.byPlaceId.get(prePlace);
      if (s) setChoice({ kind: 'place', placeId: s.place.id, name: s.name });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [atlas?.data, editing?.id]);

  useEffect(() => {
    if (!sauna.data || editing || !atlas) return;
    const mine = atlas.summaries.find((s) => s.sauna?.id === sauna.data!.id);
    setChoice(mine ? { kind: 'place', placeId: mine.place.id, name: mine.name } : { kind: 'sauna', saunaId: sauna.data.id, name: sauna.data.name });
  }, [sauna.data, atlas, editing]);

  const dateValid = isValidISODate(form.date);
  const isFuture = dateValid && form.date > today;
  const amountNum = form.amount.trim() === '' ? null : Number(form.amount.replace(/[^\d]/g, ''));
  const amountErr = form.amount && (amountNum == null || !Number.isFinite(amountNum) || amountNum > 10_000_000) ? '금액을 확인해 주세요.' : null;

  const save = useMyMutation(
    async () => {
      if (!choice) throw new ApiError('사우나를 선택해 주세요.', 'validation');
      const placeId = await resolvePlaceChoice(choice);
      if (editing) {
        await api.updateVisit(editing.id, {
          user_place_id: placeId,
          visit_date: form.date,
          visit_time: form.time || null,
          rating: form.rating,
          amount: amountNum,
          companion: form.companion || null,
          memo: form.memo.trim() || null,
        });
        return { placeId, kind: 'visit' as const };
      }
      if (isFuture) {
        const existing = atlas?.data.wishlists.find((w) => w.user_place_id === placeId && w.status === 'planned');
        if (existing) await api.updateWishlist(existing.id, { planned_date: form.date, memo: form.memo.trim() || existing.memo });
        else await api.createWishlist({ user_place_id: placeId, planned_date: form.date, memo: form.memo.trim() || null });
        return { placeId, kind: 'planned' as const };
      }
      const v = await api.createVisit({
        user_place_id: placeId,
        visit_date: form.date,
        visit_time: form.time || null,
        rating: form.rating,
        amount: amountNum,
        companion: form.companion || null,
        memo: form.memo.trim() || null,
      });
      return { placeId, kind: 'visit' as const, visit: v };
    },
    {
      success: (r) => (editing ? '방문 기록을 수정했습니다.' : r.kind === 'planned' ? '한탕 계획으로 저장했습니다.' : '방문을 기록했습니다.'),
      onSuccess: (r) => {
        if (editing) navigate(`/my/saunas/${r.placeId}`, { replace: true });
        else setSaved({ placeId: r.placeId, kind: r.kind });
      },
    },
  );

  const remove = useMyMutation(() => api.deleteVisit(editing!.id), {
    success: '방문 기록을 삭제했습니다.',
    onSuccess: () => navigate(`/my/saunas/${editing!.user_place_id}`, { replace: true }),
  });

  if (isLoading) return <LoadingBlock className="h-full" />;
  if (error) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (!atlas) return null;
  if (visitId && !editing && !remove.isPending && !remove.isSuccess) return <ErrorState error={new Error('방문 기록을 찾을 수 없습니다.')} />;

  if (saved) return <AfterSave placeId={saved.placeId} kind={saved.kind} form={form} onAnother={() => (setSaved(null), setChoice(null), setForm({ date: today, time: '', rating: null, amount: '', companion: '', memo: '' }))} />;

  return (
    <div className="mx-auto max-w-xl pb-24 lg:pb-10">
      <div className="flex items-center gap-1 px-3 pt-3">
        <IconButton label="뒤로" onClick={() => navigate(-1)}>
          <ArrowLeft className="size-5" />
        </IconButton>
        <h1 className="text-[17px] font-semibold">{editing ? '방문 기록 수정' : '방문 기록 추가'}</h1>
      </div>

      <form
        className="space-y-6 px-5 pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (choice && dateValid && !amountErr) save.mutate(undefined);
        }}
      >
        <section>
          <p className="mb-2 text-[13px] font-medium">사우나</p>
          {choice ? (
            <div className="flex items-center justify-between gap-3 rounded-md border border-pine bg-pine-soft/50 px-3 py-2.5" data-testid="chosen-place">
              <span className="min-w-0">
                <span className="block truncate text-[15px] font-medium">{choice.name}</span>
                <span className="text-[12px] text-mute">{choice.kind === 'new' ? '새 개인 장소 (위치 미확인)' : choice.kind === 'sauna' ? '등록된 사우나' : '내 장소'}</span>
              </span>
              <Button size="sm" variant="ghost" onClick={() => setChoice(null)}>
                변경
              </Button>
            </div>
          ) : (
            <PlacePicker summaries={atlas.summaries} value={choice} onChange={setChoice} returnTo="/visits/new" />
          )}
        </section>

        <Field label="방문 날짜" htmlFor="v-date" error={form.date && !dateValid ? '날짜를 확인해 주세요.' : null}>
          <Input id="v-date" type="date" value={form.date} max={editing ? today : undefined} onChange={(e) => setForm({ ...form, date: e.target.value })} required />
        </Field>
        {isFuture && !editing && (
          <Notice tone="warn">
            <CalendarClock className="mr-1 inline size-4" />
            오늘 이후 날짜는 방문 완료로 집계하지 않고 <b>한탕 계획</b>으로 저장합니다.
          </Notice>
        )}
        {isFuture && editing && <Notice tone="error">완료된 방문의 날짜를 미래로 바꿀 수 없습니다.</Notice>}

        <div className="rounded-md border border-line bg-surface">
          <button type="button" onClick={() => setDetailsOpen((o) => !o)} className="flex w-full items-center justify-between px-4 py-3 text-[14px]" aria-expanded={detailsOpen}>
            <span>
              상세 입력 <span className="text-[12px] text-mute">금액 · 메모 · 동행 · 시간</span>
            </span>
            <ChevronDown className={`size-4 transition-transform ${detailsOpen ? 'rotate-180' : ''}`} />
          </button>
          {detailsOpen && (
            <div className="space-y-5 border-t border-line px-4 py-4">
              {!isFuture && (
                <Field label="결제 금액" htmlFor="v-amount" optional error={amountErr} hint="입장료와 추가 결제를 합친 금액">
                  <div className="relative">
                    <Input id="v-amount" inputMode="numeric" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value.replace(/[^\d,]/g, '') })} placeholder="12000" />
                    <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[13px] text-mute">원</span>
                  </div>
                </Field>
              )}
              {!isFuture && (
                <div className="grid grid-cols-2 gap-3">
                  <Field label="동행" optional>
                    <Segmented
                      size="sm"
                      value={form.companion || ('none' as never)}
                      onChange={(v) => setForm({ ...form, companion: (v as string) === 'none' ? '' : (v as FormState['companion']) })}
                      options={[
                        { value: 'none' as never, label: '—' },
                        { value: 'alone', label: '혼자' },
                        { value: 'together', label: '함께' },
                      ]}
                    />
                  </Field>
                  <Field label="방문 시간" htmlFor="v-time" optional>
                    <Input id="v-time" type="time" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} />
                  </Field>
                </div>
              )}
              <Field label="개인 메모" htmlFor="v-memo" optional hint="나만 볼 수 있습니다.">
                <Textarea id="v-memo" value={form.memo} maxLength={2000} onChange={(e) => setForm({ ...form, memo: e.target.value })} />
              </Field>
            </div>
          )}
        </div>

        <div className="fixed inset-x-0 bottom-[calc(65px+env(safe-area-inset-bottom))] z-30 border-t border-line bg-surface/97 px-5 py-3 backdrop-blur lg:static lg:border-0 lg:bg-transparent lg:p-0">
          <div className="mx-auto flex max-w-xl gap-2">
            {editing && (
              <Button variant="danger" onClick={() => setConfirmDelete(true)}>
                삭제
              </Button>
            )}
            <Button type="submit" variant="primary" size="lg" className="flex-1" disabled={!choice || !dateValid || Boolean(amountErr) || (isFuture && Boolean(editing))} loading={save.isPending} data-testid="save-visit">
              {editing ? '수정 완료' : isFuture ? '한탕 계획에 담기' : '한탕 완료'}
            </Button>
          </div>
        </div>
      </form>
      <ConfirmDialog open={confirmDelete} title="방문 기록을 삭제할까요?" body="방문 횟수와 통계, 캘린더에서 함께 빠집니다." confirmLabel="삭제" danger loading={remove.isPending} onConfirm={() => remove.mutate(undefined)} onClose={() => setConfirmDelete(false)} />
    </div>
  );
}

function AfterSave({ placeId, kind, form, onAnother }: { form: FormState; placeId: string; kind: 'visit' | 'planned'; onAnother: () => void }) {
  const { atlas } = useMyAtlas();
  const s = atlas?.byPlaceId.get(placeId);
  const ord = useMemo(() => {
    if (!atlas || !s) return null;
    const visits = atlas.data.visits.filter((v: Visit) => v.user_place_id === placeId && v.visit_date <= atlas.today);
    return visits.length ? Math.max(...[...visitOrdinals(visits).values()]) : null;
  }, [atlas, s, placeId]);
  const plan = s?.plans[0];
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewDone, setReviewDone] = useState(false);
  return (
    <div className="visit-ticket mx-auto flex max-w-md flex-col items-center px-6 pt-16 pb-10 text-center" data-testid="visit-saved">
      <span className="grid size-12 place-items-center rounded-full bg-pine text-white">
        <Check className="size-6" />
      </span>
      <h1 className="mt-4 text-[20px] font-semibold">{kind === 'planned' ? '한탕 계획에 담았습니다' : '한탕 완료!'}</h1>
      <p className="ticket-date">{form.date} · {kind === 'planned' ? '예정 입욕권' : '방문 입욕권'}</p>
      {kind === 'visit' && <p className="text-sm text-mute">{[form.amount && Number(form.amount.replace(/,/g,'')).toLocaleString('ko-KR') + '원'].filter(Boolean).join(' · ')}</p>}
      {s && (
        <p className="mt-1 text-[14px] text-mute">
          {s.name}
          {kind === 'visit' && ord && <span className="num"> · {ord}번째 방문</span>}
        </p>
      )}
      {kind === 'visit' && s?.sauna && (
        <div className="mt-6 w-full text-left" data-testid="after-review">
          {reviewDone ? (
            <p className="text-center text-[13px] text-mute">평점·한줄평을 저장했습니다.</p>
          ) : reviewOpen ? (
            <MyReviewEditor saunaId={s.sauna.id} summary={s} compact onDone={() => (setReviewOpen(false), setReviewDone(true))} />
          ) : (
            <Button block onClick={() => setReviewOpen(true)} data-testid="after-review-open">
              평점·한줄평 남기기 (선택)
            </Button>
          )}
        </div>
      )}
      {kind === 'visit' && (
        <div className="mt-8 w-full space-y-2">
          <p className="mb-1 text-[13px] text-mute">기억이 생생할 때 내부를 그려 두면 좋습니다 (선택)</p>
          {plan ? (
            <ButtonLink to={`/editor/${plan.id}`} variant="primary" block>
              <SquareDashed className="size-4" /> 기존 평면도 수정하기
            </ButtonLink>
          ) : (
            <ButtonLink to={`/editor/new?place=${placeId}`} variant="primary" block>
              <SquareDashed className="size-4" /> 내부 평면도 만들기
            </ButtonLink>
          )}
          {s?.sauna && (
            <ButtonLink to={`/explore/saunas/${s.sauna.id}`} block>
              공개 탕 도면 확인하기
            </ButtonLink>
          )}
        </div>
      )}
      <div className="mt-6 flex gap-4 text-[14px]">
        <Link to={`/my/saunas/${placeId}`} className="text-pine">
          장소 보기
        </Link>
        <button type="button" onClick={onAnother} className="text-pine">
          다른 기록 추가
        </button>
        <Link to="/my/map" className="text-pine">
          나의 지도
        </Link>
      </div>
    </div>
  );
}

