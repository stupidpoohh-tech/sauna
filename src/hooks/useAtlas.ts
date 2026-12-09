import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { api, type MyData } from '@/lib/api';
import { buildPlaceSummaries, type PlaceSummary } from '@/lib/domain/places';
import { todayLocal } from '@/lib/domain/dates';
import { useAuth } from '@/stores/auth';
import { toast } from '@/stores/toast';

export const MY_KEY = ['my'] as const;

export function useToday(): string {
  // recomputed per render; cheap and keeps "today" correct across midnight
  return todayLocal();
}

export function useMyData() {
  const user = useAuth((s) => s.user);
  return useQuery({
    queryKey: [...MY_KEY, user?.id],
    queryFn: () => api.getMyData(),
    enabled: Boolean(user),
    staleTime: 30_000,
  });
}

export interface MyAtlas {
  data: MyData;
  summaries: PlaceSummary[];
  byPlaceId: Map<string, PlaceSummary>;
  today: string;
}

export function useMyAtlas() {
  const q = useMyData();
  const today = useToday();
  const atlas = useMemo<MyAtlas | null>(() => {
    if (!q.data) return null;
    const summaries = buildPlaceSummaries({ ...q.data, today });
    return { data: q.data, summaries, byPlaceId: new Map(summaries.map((s) => [s.place.id, s])), today };
  }, [q.data, today]);
  return { ...q, atlas };
}

/** Mutation that refreshes personal data (map, counts, stats, calendar) on success. */
export function useMyMutation<TVars, TResult>(
  fn: (vars: TVars) => Promise<TResult>,
  opts: { success?: string | ((r: TResult) => string | null); extraKeys?: QueryKey[]; onSuccess?: (r: TResult, v: TVars) => void } = {},
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (r, v) => {
      // 개인 기록 변경(방문·평점·장소 숨김)은 탕방 공개 집계에도 반영될 수 있어 함께 무효화합니다.
      await Promise.all([qc.invalidateQueries({ queryKey: MY_KEY }), qc.invalidateQueries({ queryKey: ['discover'] }), ...(opts.extraKeys ?? []).map((k) => qc.invalidateQueries({ queryKey: k }))]);
      const msg = typeof opts.success === 'function' ? opts.success(r) : opts.success;
      if (msg) toast.show(msg);
      opts.onSuccess?.(r, v);
    },
    onError: (e) => toast.error(e),
  });
}
