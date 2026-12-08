/** 한탕주의자 검색 결과: 서버 검색(공개 + 검색 노출 동의 사용자만) + 페이지 단위 로딩. */
import { Link } from 'react-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { Button, ErrorState, LoadingBlock } from '@/components/ui';
import { ProfileAvatar } from './bits';

export function UserSearchResults({ query }: { query: string }) {
  const q = query.trim();
  const res = useInfiniteQuery({
    queryKey: ['profile-search', q],
    enabled: q.length >= 2,
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api.searchProfiles(q, pageParam),
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, p) => n + p.items.length, 0);
      return loaded < last.total && last.items.length > 0 ? loaded : undefined;
    },
  });
  if (q.length < 2) return <p className="explorer-note" data-testid="user-search-hint">닉네임이나 아이디를 두 글자 이상 입력해 주세요.</p>;
  if (res.isLoading) return <LoadingBlock className="min-h-24" />;
  if (res.error) return <ErrorState error={res.error} onRetry={() => res.refetch()} />;
  const items = res.data?.pages.flatMap((p) => p.items) ?? [];
  if (!items.length)
    return (
      <p className="explorer-note" data-testid="user-search-empty">
        &lsquo;{q}&rsquo;와 일치하는 공개 프로필이 없습니다. 검색 노출을 허용한 한탕주의자만 찾을 수 있습니다.
      </p>
    );
  return (
    <>
      <ul className="user-results" data-testid="user-results">
        {items.map((u) => (
          <li key={u.id}>
            <Link to={`/users/${u.username}`} className="user-row" data-testid="user-result">
              <ProfileAvatar avatarKey={u.avatar_key} size={44} />
              <span className="min-w-0 flex-1">
                <span className="user-row-name">{u.display_name}</span>
                <span className="user-row-id">@{u.username}</span>
                {u.bio && <span className="user-row-bio">{u.bio}</span>}
              </span>
              <span className="user-row-stats num">
                {u.collected_count != null && <span>도감 {u.collected_count}</span>}
                {u.review_count != null && <span>한줄평 {u.review_count}</span>}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {res.hasNextPage && (
        <div className="mt-3 flex justify-center">
          <Button size="sm" loading={res.isFetchingNextPage} onClick={() => res.fetchNextPage()}>
            더 보기
          </Button>
        </div>
      )}
    </>
  );
}
