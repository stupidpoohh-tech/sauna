import { Link } from 'react-router';
import { Heart } from 'lucide-react';
import type { Publication } from '@/lib/types';
import { formatDotDate } from '@/lib/domain/dates';
import { facilityTypesIncluded } from '@/lib/floorplan/ops';
import { zoneGender, zoneLabel } from '@/lib/floorplan/types';
import { CATEGORY_GROUPS } from '@/lib/floorplan/modules';
import { PlanThumb } from '@/components/plan/PlanSvg';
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
