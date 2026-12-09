/**
 * 지역·시설별 장소 목록(/explore/area/:region, /explore/area/:region/:feature, /explore/feature/:feature).
 * 새 데이터를 만들지 않고 공개 장소 목록을 같은 규칙(src/lib/seo/topics)으로 거릅니다.
 * 장소가 기준(3곳) 미만이면 서버가 noindex를 붙입니다. 화면은 탕방 카드 디자인을 그대로 씁니다.
 */
import { useMemo } from 'react';
import { Link, useLocation } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { featureInfo, parseTopicPath, relatedTopics, topicMatches, topicName, topicPath, topicTitle } from '@/lib/seo/topics';
import { useDocumentTitle } from '@/lib/seo/title';
import { EmptyState, ErrorState, LoadingBlock, ButtonLink } from '@/components/ui';
import { NotFoundPage } from '@/pages/MiscPages';
import { PlaceCard, Section } from '@/pages/DiscoveryPage';

export function TopicPage() {
  const { pathname } = useLocation();
  const topic = useMemo(() => parseTopicPath(pathname), [pathname]);
  const feature = topic?.feature ? featureInfo(topic.feature) : null;
  const q = useQuery({
    queryKey: ['saunas', 'topic', feature?.key ?? 'all'],
    queryFn: () => api.listSaunas({ features: feature ? [feature.key] : [], limit: 1000 }),
    enabled: Boolean(topic),
    staleTime: 60_000,
  });
  const list = useMemo(() => (topic && q.data ? q.data.filter((s) => topicMatches(topic, s)).sort((a, b) => a.name.localeCompare(b.name, 'ko')) : []), [topic, q.data]);
  const related = useMemo(() => (topic && q.data && !(topic.region && topic.feature) ? relatedTopics(topic, q.data) : []), [topic, q.data]);
  useDocumentTitle(topic ? topicTitle(topic) : null);

  if (!topic) return <NotFoundPage />;
  const name = topicName(topic);
  return (
    <div className="discover-page" data-testid="topic-page">
      <header className="discover-header">
        <p className="eyebrow">SAUNA ALERT · {topic.region && topic.feature ? 'AREA · FEATURE' : topic.region ? 'AREA' : 'FEATURE'}</p>
        <h1>{name} 목욕탕·사우나</h1>
      </header>
      <div className="discover-body">
        {q.isLoading && <LoadingBlock />}
        {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} className="discover-error" />}
        {q.data && (
          <Section title={`${name} ${list.length}곳`} caption={feature ? `${feature.label} 시설이 '있음'으로 등록된 공개 장소입니다.` : '공개된 장소를 이름순으로 보여 줍니다.'} testId="topic-list">
            {list.length ? (
              <div className="discover-card-grid">
                {list.map((s) => (
                  <PlaceCard key={s.id} s={s} />
                ))}
              </div>
            ) : (
              <EmptyState title="아직 등록된 장소가 없습니다" action={<ButtonLink to="/">전국 목욕탕 지도로 가기</ButtonLink>} />
            )}
          </Section>
        )}
        {related.length > 0 && (
          <Section title={topic.region ? '시설별로 보기' : '지역별로 보기'} testId="topic-related">
            <div className="discover-chips">
              {related.map((r) => (
                <Link key={topicPath(r.topic)} to={topicPath(r.topic)}>
                  {topicName(r.topic)} {r.count}곳
                </Link>
              ))}
            </div>
          </Section>
        )}
      </div>
    </div>
  );
}
