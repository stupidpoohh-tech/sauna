/**
 * MY 안의 공개 관련 화면.
 *  - /my/profile : 프로필 편집(닉네임·공개 아이디·프로필 그림·한줄 소개) + 공개 프로필 미리보기
 *  - /my/privacy : 개인정보 공개 설정(새 계정은 모두 공개·집계 동의가 기본, 언제든 끌 수 있음) + 장소별 공개 프로필 표시
 *  - /my/reviews : 나의 평점·한줄평 목록
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye } from 'lucide-react';
import { api } from '@/lib/api';
import { AVATAR_KEYS, AVATAR_LABEL, BIO_MAX, USERNAME_RE, type AvatarKey, type PrivacySettings } from '@/lib/social';
import { useMyAtlas, useMyMutation } from '@/hooks/useAtlas';
import { useAuth } from '@/stores/auth';
import { toast } from '@/stores/toast';
import { formatDotDate } from '@/lib/domain/dates';
import { BathSprite } from '@/components/BathSprite';
import { PlaceTypeArtwork } from '@/components/PlaceTypeArtwork';
import { Button, ButtonLink, EmptyState, ErrorState, Field, Input, LoadingBlock, Notice, PageHeader, Textarea } from '@/components/ui';
import { RatingMarks } from '@/components/social/bits';
import { cn } from '@/lib/cn';

function useProfile() {
  const user = useAuth((s) => s.user);
  return useQuery({ queryKey: ['profile', user?.id], queryFn: () => api.getMyProfile(), enabled: Boolean(user) });
}
function usePrivacy() {
  const user = useAuth((s) => s.user);
  return useQuery({ queryKey: ['privacy', user?.id], queryFn: () => api.getPrivacy(), enabled: Boolean(user) });
}

export function ProfileEditPage() {
  const qc = useQueryClient();
  const profile = useProfile();
  const privacy = usePrivacy();
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [avatar, setAvatar] = useState<AvatarKey>('mascot');
  const [bio, setBio] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!profile.data) return;
    setName(profile.data.display_name);
    setUsername(profile.data.username ?? '');
    setAvatar(profile.data.avatar_key);
    setBio(profile.data.bio ?? '');
  }, [profile.data]);

  if (profile.isLoading) return <LoadingBlock className="h-full" />;
  if (profile.error) return <ErrorState error={profile.error} onRetry={() => profile.refetch()} />;
  const p = profile.data;
  const idNorm = username.trim().toLowerCase();
  const idError = idNorm && !USERNAME_RE.test(idNorm) ? '영문 소문자·숫자·밑줄(_) 3~20자로 정해 주세요.' : null;
  const nameError = name.trim().length === 0 ? '닉네임을 입력해 주세요.' : null;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.updateMyProfile({ display_name: name.trim(), username: idNorm || null, avatar_key: avatar, bio: bio.trim() || null });
      await Promise.all([qc.invalidateQueries({ queryKey: ['profile'] }), qc.invalidateQueries({ queryKey: ['public-profile'] }), qc.invalidateQueries({ queryKey: ['reviews'] })]);
      toast.show('프로필을 저장했습니다.');
    } catch (e) {
      setError(e instanceof Error ? e.message : '저장하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl px-5 pb-16 lg:px-8">
      <PageHeader eyebrow={<Link to="/my">MY</Link>} title="프로필 편집" className="px-0 lg:px-0" />
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!idError && !nameError) void save();
        }}
      >
        <fieldset>
          <legend className="mb-2 text-[13px] font-medium">프로필 그림</legend>
          <div className="grid grid-cols-6 gap-2" role="radiogroup" aria-label="프로필 그림">
            {AVATAR_KEYS.map((k) => (
              <button key={k} type="button" role="radio" aria-checked={avatar === k} aria-label={AVATAR_LABEL[k]} onClick={() => setAvatar(k)} className={cn('grid aspect-square place-items-center rounded-full border-2 bg-[#f0f7fc]', avatar === k ? 'border-[#075bb5]' : 'border-transparent')}>
                <BathSprite name={k} size={40} />
              </button>
            ))}
          </div>
          <p className="mt-1 text-[12px] text-mute">한탕주의보 캐릭터 중에서 고릅니다. 사진 업로드는 지원하지 않습니다.</p>
        </fieldset>
        <Field label="닉네임" htmlFor="pf-name" error={nameError}>
          <Input id="pf-name" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="공개 아이디" htmlFor="pf-id" optional error={idError} hint={<>공개 프로필 주소에 쓰입니다: /users/{idNorm || '아이디'} · 이메일은 공개되지 않습니다.</>}>
          <Input id="pf-id" value={username} maxLength={20} autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={(e) => setUsername(e.target.value.toLowerCase())} placeholder="예: tang_lover" data-testid="pf-username" />
        </Field>
        <Field label="한줄 자기소개" htmlFor="pf-bio" optional hint={`${bio.trim().length}/${BIO_MAX}`}>
          <Textarea id="pf-bio" value={bio} maxLength={BIO_MAX} rows={2} onChange={(e) => setBio(e.target.value)} placeholder="좋아하는 탕이나 한탕 스타일을 적어 보세요." />
        </Field>
        {error && (
          <div data-testid="profile-error">
            <Notice tone="error">{error}</Notice>
          </div>
        )}
        <Button type="submit" variant="primary" loading={busy} disabled={Boolean(idError || nameError)} data-testid="profile-save">
          저장
        </Button>
      </form>
      <section className="mt-10 border-t border-line pt-6">
        <h2 className="text-[15px] font-semibold">공개 프로필</h2>
        <p className="mt-1 text-[13px] text-mute">
          {privacy.data?.is_public ? '공개 중입니다. 공개 설정에서 고른 항목만 다른 사람에게 보입니다.' : '꺼져 있습니다. 다른 한탕주의자는 나의 프로필을 볼 수 없습니다.'}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <ButtonLink to="/my/privacy">개인정보 공개 설정</ButtonLink>
          {p?.username ? (
            <ButtonLink to={`/users/${p.username}?preview=1`}>
              <Eye className="size-4" /> 공개 프로필 미리보기
            </ButtonLink>
          ) : (
            <span className="self-center text-[12px] text-mute">공개 아이디를 저장하면 미리보기와 공개 프로필을 쓸 수 있습니다.</span>
          )}
        </div>
      </section>
    </div>
  );
}

const PRIVACY_ITEMS: { key: keyof PrivacySettings; label: string; hint: string; needsPublic?: boolean; disabled?: string }[] = [
  { key: 'is_public', label: '공개 프로필', hint: '켜면 /users/아이디 주소로 다른 사람이 아래에서 고른 항목을 볼 수 있습니다.' },
  { key: 'is_searchable', label: '한탕주의자 검색에 노출', hint: '닉네임·아이디로 나를 찾을 수 있게 합니다. 이메일로는 검색되지 않습니다.', needsPublic: true },
  { key: 'show_visited_places', label: '방문한 목욕탕(도감·한탕지도) 공개', hint: '방문 날짜와 순서는 공개되지 않습니다.', needsPublic: true },
  { key: 'show_total_visit_count', label: '누적 방문 횟수 공개', hint: '프로필 목욕권에 전체 한탕 횟수를 표시합니다.', needsPublic: true },
  { key: 'show_place_visit_count', label: '장소별 방문 횟수 공개', hint: '도감·지도에 장소별 한탕 횟수를 표시합니다. 자주 가는 곳이 드러날 수 있습니다.', needsPublic: true },
  { key: 'show_ratings', label: '공개 평점을 프로필에 표시', hint: '평점 공개를 고른 장소의 평점만 프로필에 보입니다.', needsPublic: true },
  { key: 'show_reviews', label: '공개 한줄평을 프로필에 표시', hint: '한줄평 공개를 고른 것만 모아 보여 줍니다.', needsPublic: true },
  { key: 'show_public_floorplans', label: '공개 도면을 프로필에 표시', hint: '이미 공개한 탕 도면만 모아 보여 줍니다. 도면 공개 여부 자체는 바뀌지 않습니다.', needsPublic: true },
  { key: 'share_activity', label: '공개 활동을 한탕 소식에 공유', hint: '한탕 소식은 아직 운영하지 않습니다. 지금은 켜도 아무것도 공유되지 않아 선택할 수 없습니다.', disabled: '준비 중' },
];

const REVIEW_ITEMS: { key: keyof PrivacySettings; label: string; hint: string }[] = [
  { key: 'review_rating_public', label: '평점 공개', hint: '목욕탕 한줄평 탭에 내 평점이 닉네임과 함께 보입니다. 끄더라도 평균 평점에는 반영됩니다(누구의 평점인지는 보이지 않음).' },
  { key: 'review_text_public', label: '한줄평 공개', hint: '남긴 한줄평이 닉네임과 함께 다른 한탕주의자에게 보입니다.' },
];

const STATS_ITEMS: { key: keyof PrivacySettings; label: string; hint: string }[] = [
  {
    key: 'share_visit_stats',
    label: '목욕탕 방문 통계 집계 참여',
    hint: '나의 방문 장소 목록·날짜·횟수를 직접 공개하지 않고, 여러 한탕주의자의 방문을 합산한 방문 통계에만 더해집니다. 지금은 탕방에 방문 통계 화면이 없어 어디에도 표시되지 않으며, 나중에 표시하더라도 방문자가 5명 이상인 목욕탕만 숫자가 공개됩니다. 공개 프로필과는 따로 정합니다. 언제든 끌 수 있고, 끄면 다음 조회부터 바로 빠집니다.',
  },
  {
    key: 'visit_stats_include_past',
    label: '동의 이전 기록도 포함',
    hint: '끄면 동의한 뒤 새로 기록한 방문만 집계됩니다. 켜면 이미 기록해 둔 방문도 함께 집계됩니다.',
  },
];

export function PrivacyPage() {
  const qc = useQueryClient();
  const user = useAuth((s) => s.user);
  const privacy = usePrivacy();
  const profile = useProfile();
  const { atlas } = useMyAtlas();
  const [saving, setSaving] = useState<keyof PrivacySettings | null>(null);
  const hide = useMyMutation((v: { id: string; hidden: boolean }) => api.updatePlace(v.id, { hidden_from_profile: v.hidden }), { extraKeys: [['public-profile']] });

  if (privacy.isLoading || profile.isLoading) return <LoadingBlock className="h-full" />;
  if (privacy.error) return <ErrorState error={privacy.error} onRetry={() => privacy.refetch()} />;
  const s = privacy.data!;
  const username = profile.data?.username;

  const toggle = async (key: keyof PrivacySettings, value: boolean) => {
    if (key === 'is_public' && value && !username) return toast.error(new Error('공개 아이디를 먼저 정해 주세요. MY › 프로필 편집에서 저장할 수 있습니다.'));
    setSaving(key);
    const patch: Partial<PrivacySettings> = { [key]: value };
    if (key === 'is_public' && !value) patch.is_searchable = false;
    if (key === 'share_visit_stats' && !value) patch.visit_stats_include_past = false;
    try {
      qc.setQueryData(['privacy', user?.id], { ...s, ...patch });
      await api.updatePrivacy(patch);
      await Promise.all([qc.invalidateQueries({ queryKey: ['privacy'] }), qc.invalidateQueries({ queryKey: ['my-review'] }), qc.invalidateQueries({ queryKey: ['my-reviews'] }), qc.invalidateQueries({ queryKey: ['sauna'] }), qc.invalidateQueries({ queryKey: ['public-profile'] }), qc.invalidateQueries({ queryKey: ['reviews'] }), qc.invalidateQueries({ queryKey: ['profile-search'] }), qc.invalidateQueries({ queryKey: ['discover'] })]);
    } catch (e) {
      toast.error(e);
      await qc.invalidateQueries({ queryKey: ['privacy'] });
    } finally {
      setSaving(null);
    }
  };

  const places = (atlas?.summaries ?? []).filter((x) => x.place.sauna_id && x.visitCount > 0).sort((a, b) => a.name.localeCompare(b.name, 'ko'));

  return (
    <div className="mx-auto max-w-xl px-5 pb-16 lg:px-8">
      <PageHeader eyebrow={<Link to="/my">MY</Link>} title="개인정보 공개 설정" className="px-0 lg:px-0" />
      <Notice>
        새 계정은 아래 항목이 모두 켜진 상태로 시작합니다(한탕 소식 공유 제외). 원하지 않는 항목은 언제든 끌 수 있습니다. 개인 메모·지출·방문 날짜와 시간·한탕 계획은 어떤 설정에서도 공개되지 않습니다.
      </Notice>
      <ul className="mt-4" data-testid="privacy-settings">
        {PRIVACY_ITEMS.map((it) => {
          const off = Boolean(it.disabled) || (it.key === 'is_searchable' && !s.is_public);
          return (
            <li key={it.key} className={cn('switch-row', off && 'is-disabled')}>
              <label htmlFor={`pv-${it.key}`} className="min-w-0">
                <p>
                  {it.label} {it.disabled && <span className="explorer-badge">{it.disabled}</span>}
                </p>
                <small>{it.hint}</small>
              </label>
              <input id={`pv-${it.key}`} type="checkbox" role="switch" checked={s[it.key]} disabled={off || saving === it.key} onChange={(e) => void toggle(it.key, e.target.checked)} data-testid={`pv-${it.key}`} />
            </li>
          );
        })}
      </ul>
      <h2 className="mt-8 text-[15px] font-semibold">평점·한줄평 공개</h2>
      <p className="mt-1 text-[12px] text-mute">평가를 남길 때마다 고르지 않고 여기 설정을 따릅니다. 바꾸면 지금까지 남긴 평가에도 바로 적용됩니다. 공개는 방문이 확인된 평가에만 적용됩니다.</p>
      <ul className="mt-1" data-testid="review-settings">
        {REVIEW_ITEMS.map((it) => (
          <li key={it.key} className="switch-row">
            <label htmlFor={`pv-${it.key}`} className="min-w-0">
              <p>{it.label}</p>
              <small>{it.hint}</small>
            </label>
            <input id={`pv-${it.key}`} type="checkbox" role="switch" checked={s[it.key]} disabled={saving === it.key} onChange={(e) => void toggle(it.key, e.target.checked)} data-testid={`pv-${it.key}`} />
          </li>
        ))}
      </ul>
      <h2 className="mt-8 text-[15px] font-semibold">탕방 방문 통계</h2>
      <ul className="mt-1" data-testid="stats-settings">
        {STATS_ITEMS.map((it) => {
          const off = it.key === 'visit_stats_include_past' && !s.share_visit_stats;
          return (
            <li key={it.key} className={cn('switch-row', off && 'is-disabled')}>
              <label htmlFor={`pv-${it.key}`} className="min-w-0">
                <p>{it.label}</p>
                <small>{it.hint}</small>
              </label>
              <input id={`pv-${it.key}`} type="checkbox" role="switch" checked={s[it.key]} disabled={off || saving === it.key} onChange={(e) => void toggle(it.key, e.target.checked)} data-testid={`pv-${it.key}`} />
            </li>
          );
        })}
      </ul>
      {!s.is_public && <p className="mt-2 text-[12px] text-mute">공개 프로필이 꺼져 있으면 위의 공개 프로필 항목을 켜 두어도 다른 사람에게 보이지 않습니다. 미리보기로 구성만 확인할 수 있습니다.</p>}
      <div className="mt-4 rounded-md bg-[#f0f7fc] p-3 text-[12px] leading-relaxed text-[#24364a]">
        공개 프로필을 꺼도 공개로 둔 평점·한줄평과 도면은 목욕탕 상세 화면에 닉네임과 함께 계속 보이며, 그 목욕탕에 다녀왔다는 사실이 드러날 수 있습니다. 평점·한줄평은 위의 '평점·한줄평 공개'를, 도면은 도면 공개 화면에서 비공개로 바꾸세요.
      </div>
      {username && (
        <ButtonLink to={`/users/${username}?preview=1`} className="mt-4">
          <Eye className="size-4" /> 공개 프로필 미리보기
        </ButtonLink>
      )}

      <section className="mt-10">
        <h2 className="text-[15px] font-semibold">장소별 공개 프로필·방문 통계 포함</h2>
        <p className="mt-1 text-[12px] text-mute">끈 장소는 공개 프로필의 도감·지도·한줄평·도면 목록과 누적 방문 횟수, 탕방 방문 통계에서 빠집니다. 상위 설정보다 더 제한적인 쪽이 적용됩니다.</p>
        {places.length === 0 ? (
          <p className="mt-3 text-[13px] text-mute">위치가 확인된 방문 장소가 없습니다.</p>
        ) : (
          <ul className="mt-2" data-testid="place-visibility">
            {places.map((x) => (
              <li key={x.place.id} className="switch-row">
                <label htmlFor={`pl-${x.place.id}`} className="flex min-w-0 items-center gap-2">
                  <PlaceTypeArtwork category={x.category} size={28} />
                  <span className="min-w-0">
                    <p className="truncate">{x.name}</p>
                    <small>{x.region ?? '지역 미확인'} · {x.visitCount}회</small>
                  </span>
                </label>
                <input id={`pl-${x.place.id}`} type="checkbox" role="switch" checked={!x.place.hidden_from_profile} disabled={hide.isPending} onChange={(e) => hide.mutate({ id: x.place.id, hidden: !e.target.checked })} aria-label={`${x.name} 공개 프로필에 표시`} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export function MyReviewsPage() {
  const user = useAuth((s) => s.user);
  const q = useQuery({ queryKey: ['my-reviews', user?.id], queryFn: () => api.listMyReviews(), enabled: Boolean(user) });
  if (q.isLoading) return <LoadingBlock className="h-full" />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const items = q.data ?? [];
  return (
    <div className="mx-auto max-w-2xl px-5 pb-16 lg:px-8">
      <PageHeader eyebrow={<Link to="/my">MY</Link>} title="나의 한줄평" className="px-0 lg:px-0" />
      {items.length === 0 ? (
        <EmptyState title="아직 남긴 한줄평이 없습니다" body="다녀온 목욕탕 상세 화면의 한줄평 탭에서 평점과 한줄평을 남길 수 있습니다." />
      ) : (
        <ul className="review-list" data-testid="my-reviews">
          {items.map((r) => (
            <li key={r.id}>
              <span className={'explorer-art type-' + (r.sauna?.category ?? 'other')}>
                <PlaceTypeArtwork category={r.sauna?.category} size={40} />
              </span>
              <Link to={`/explore/saunas/${r.sauna_id}?tab=reviews`} className="min-w-0 flex-1">
                <span className="review-author">{r.sauna?.name ?? '목욕탕'}</span>
                <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
                  <RatingMarks value={r.rating} size={14} />
                  <span className="explorer-badge">{r.is_rating_public ? '평점 공개' : '평점 비공개'}</span>
                  <span className="explorer-badge">{r.is_review_public ? '한줄평 공개' : '한줄평 비공개'}</span>
                  {r.status === 'hidden' && <span className="explorer-badge is-visited">운영 제한</span>}
                  {!r.visit_verified && <span className="explorer-badge is-visited">방문 기록 없음 · 공개 제외</span>}
                </span>
                {r.content && <p className="review-body">{r.content}</p>}
                <span className="review-meta num">{formatDotDate(r.updated_at)} 수정</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
