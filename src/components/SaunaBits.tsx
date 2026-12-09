import { useNavigate } from 'react-router';
import { BookmarkPlus } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { CATEGORY_LABEL, OPERATING_LABEL, type Category, type Sauna } from '@/lib/types';
import { regionFromAddress } from '@/lib/domain/normalize';
import { useAuth } from '@/stores/auth';
import { useMyMutation } from '@/hooks/useAtlas';
import { Button } from '@/components/ui';
import { toast } from '@/stores/toast';
import { cn } from '@/lib/cn';
import { FEATURES, type FeatureKey } from '@/lib/placeInfo';

export function categoryLabel(c: Category | null | undefined): string {
  return c ? CATEGORY_LABEL[c] : '유형 미지정';
}

export function saunaRegion(s: Pick<Sauna, 'region' | 'address'>): string {
  return s.region ?? regionFromAddress(s.address) ?? '지역 미확인';
}

export function OperatingTag({ status, className }: { status: Sauna['operating_status']; className?: string }) {
  if (status === 'operating') return null;
  return <span className={cn('rounded-sm border border-danger/30 px-1.5 py-0.5 text-[11px] text-danger', className)}>{OPERATING_LABEL[status]}</span>;
}

/** Add a public sauna to the wishlist (creates the personal place entry if needed). */
export function useAddToWishlist() {
  const user = useAuth((s) => s.user);
  const navigate = useNavigate();
  const m = useMyMutation(
    async (saunaId: string) => {
      const place = await api.ensurePlaceForSauna(saunaId);
      try {
        await api.createWishlist({ user_place_id: place.id });
        return 'added' as const;
      } catch (e) {
        if (e instanceof ApiError && e.code === 'conflict') return 'exists' as const;
        throw e;
      }
    },
    { success: (r) => (r === 'added' ? '한탕 계획에 추가했습니다.' : '이미 한탕 계획에 있는 장소입니다.') },
  );
  return {
    ...m,
    add: (saunaId: string) => {
      if (!user) {
        toast.show('로그인이 필요합니다.', { label: '로그인', onClick: () => navigate(`/auth/login?next=${encodeURIComponent(window.location.pathname)}`) });
        return;
      }
      m.mutate(saunaId);
    },
  };
}

export function WishlistButton({ saunaId, size = 'md', className }: { saunaId: string; size?: 'sm' | 'md'; className?: string }) {
  const w = useAddToWishlist();
  return (
    <Button size={size} onClick={() => w.add(saunaId)} loading={w.isPending} className={className}>
      <BookmarkPlus className="size-4" /> 한탕 계획
    </Button>
  );
}

/** 확인된(있음) 핵심 속성만 작은 태그로 */
export function FeatureTags({ s, className }: { s: Partial<Record<FeatureKey, string>>; className?: string }) {
  const on = FEATURES.filter(([k]) => s[k] === 'yes');
  if (!on.length) return null;
  return (
    <span className={cn('feature-tags', className)} data-testid="feature-tags">
      {on.map(([k, label]) => (
        <span key={k} className="feature-tag">
          {label}
        </span>
      ))}
    </span>
  );
}

