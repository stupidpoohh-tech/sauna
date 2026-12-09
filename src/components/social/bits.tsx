/** 소셜 공용 조각: 프로필 그림, 평균 평점, 한탕 계획(나도 한탕) 저장 버튼. */
import { useNavigate } from 'react-router';
import { Bookmark, Check } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { BathSprite } from '@/components/BathSprite';
import { useMyAtlas, useMyMutation } from '@/hooks/useAtlas';
import { useAuth } from '@/stores/auth';
import { AVATAR_KEYS, type AvatarKey } from '@/lib/social';
import { cn } from '@/lib/cn';

export function ProfileAvatar({ avatarKey, size = 40, className }: { avatarKey?: string | null; size?: number; className?: string }) {
  const key = (AVATAR_KEYS as readonly string[]).includes(avatarKey ?? '') ? (avatarKey as AvatarKey) : 'mascot';
  return (
    <span className={cn('profile-avatar', className)} style={{ width: size, height: size }} aria-hidden="true">
      <BathSprite name={key} size={size - 4} />
    </span>
  );
}

function Mark({ filled, size }: { filled: boolean; size: number }) {
  return <img alt="" src={filled ? '/social/hit.webp' : '/social/target.webp'} width={size} height={size} style={{ imageRendering: 'pixelated' }} />;
}

/** 개인(정수) 평점: 명중 에셋만. 평점이 없으면 아무것도 그리지 않습니다. */
export function RatingMarks({ value, size = 16, className }: { value: number | null | undefined; size?: number; className?: string }) {
  if (value == null) return null;
  return (
    <span role="img" aria-label={`5점 만점에 ${value}점`} className={cn('inline-flex shrink-0 items-center gap-0.5', className)}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Mark key={n} filled={n <= value} size={size} />
      ))}
    </span>
  );
}

/** 평균 평점(방문 확인 평점 전체): 명중 에셋 1개 + 정확한 소수점 첫째 자리 + 평가 수. 평가가 없으면 표시하지 않습니다(0점과 구분). */
export function PublicScore({ avg, count, className, size = 16 }: { avg: number | null | undefined; count: number; className?: string; size?: number }) {
  if (avg == null || count === 0) return null;
  return (
    <span className={cn('inline-flex items-center gap-1 num', className)} aria-label={`평균 ${avg.toFixed(1)}점, ${count}명 평가`}>
      <Mark filled size={size} />
      <b className="font-semibold text-ink">{avg.toFixed(1)}</b>
      <span className="text-mute">({count.toLocaleString('ko-KR')})</span>
    </span>
  );
}

/**
 * 한탕 계획 저장(나도 한탕). 기존 wishlists를 그대로 씁니다(장소당 진행 중 계획 1건, DB 유일 인덱스).
 * 이미 방문한 장소도 재방문 계획으로 저장할 수 있습니다.
 */
export function usePlanToggle(saunaId: string | null | undefined) {
  const user = useAuth((s) => s.user);
  const navigate = useNavigate();
  const my = useMyAtlas();
  const summary = saunaId ? my.atlas?.summaries.find((s) => s.place.sauna_id === saunaId) : undefined;
  const planned = Boolean(summary?.wishlist);
  const m = useMyMutation(
    async () => {
      if (!saunaId) return 'noop' as const;
      if (summary?.wishlist) {
        await api.deleteWishlist(summary.wishlist.id);
        return 'removed' as const;
      }
      const place = summary?.place ?? (await api.ensurePlaceForSauna(saunaId));
      try {
        await api.createWishlist({ user_place_id: place.id });
        return 'added' as const;
      } catch (e) {
        if (e instanceof ApiError && e.code === 'conflict') return 'exists' as const;
        throw e;
      }
    },
    { success: (r) => (r === 'added' ? '한탕 계획에 저장했습니다. MY › 한탕 계획에서 볼 수 있습니다.' : r === 'removed' ? '한탕 계획에서 뺐습니다.' : r === 'exists' ? '이미 한탕 계획에 있는 장소입니다.' : null) },
  );
  const toggle = () => {
    if (!user) return navigate(`/auth/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    if (my.isLoading || my.error) return;
    m.mutate(undefined);
  };
  return { planned, toggle, pending: m.isPending, ready: !user || Boolean(my.atlas) };
}

export function PlanSaveButton({ saunaId, label = '나도 한탕', className }: { saunaId: string; label?: string; className?: string }) {
  const p = usePlanToggle(saunaId);
  return (
    <button
      type="button"
      className={cn('plan-save', p.planned && 'is-saved', className)}
      aria-pressed={p.planned}
      disabled={p.pending || !p.ready}
      data-testid="plan-save"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        p.toggle();
      }}
    >
      {p.planned ? <Check className="size-3.5" /> : <Bookmark className="size-3.5" />}
      {p.planned ? '계획 저장됨' : label}
    </button>
  );
}
