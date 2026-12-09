/**
 * 실제 주소를 분석용 화면 패턴으로 바꿉니다. 장소·기록 ID, 사용자 이름, 쿼리 문자열은 남기지 않습니다.
 * null = 기록하지 않는 화면(바로 다른 주소로 넘기는 화면, 관리자 화면).
 */
const PATTERNS: [RegExp, string | null][] = [
  [/^\/$/, '/'],
  [/^\/explore$/, null], // 홈으로 넘김
  [/^\/discover$/, '/discover'],
  [/^\/users\/[^/]+$/, '/users/:username'],
  [/^\/explore\/saunas\/[^/]+$/, '/explore/saunas/:id'],
  [/^\/explore\/saunas\/[^/]+\/compare$/, '/explore/saunas/:id/compare'],
  [/^\/explore\/saunas\/[^/]+\/edit$/, '/explore/saunas/:id/edit'],
  [/^\/explore\/plans\/[^/]+$/, '/explore/plans/:id'],
  [/^\/auth\/(login|signup)$/, '/auth/$1'],
  [/^\/my$/, '/my'],
  [/^\/my\/saunas\/[^/]+$/, '/my/saunas/:id'],
  [/^\/my\/(map|collection|wishlist|plans|calendar|statistics|settings|profile|privacy|reviews|import|locations)$/, '/my/$1'],
  [/^\/visits\/new$/, '/visits/new'],
  [/^\/visits\/[^/]+\/edit$/, '/visits/:id/edit'],
  [/^\/editor\/new$/, '/editor/new'],
  [/^\/editor\/[^/]+$/, '/editor/:id'],
  [/^\/saunas\/new$/, '/saunas/new'],
  [/^\/admin(\/.*)?$/, null], // 관리자 사용은 집계하지 않음
  // 지역·시설 목록(검색 유입용). 운영 DB 허용 목록(analytics_routes)에 없으므로 마이그레이션 전까지 기록하지 않습니다.
  [/^\/explore\/(area|feature)\/.+$/, null],
];

export function routePattern(pathname: string): string | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  for (const [re, pattern] of PATTERNS) {
    const m = path.match(re);
    if (m) return pattern === null ? null : pattern.replace('$1', m[1] ?? '');
  }
  return '/not_found';
}

/** 화면 패턴의 한국어 이름(관리자 대시보드 표시용) */
export const ROUTE_LABEL: Record<string, string> = {
  '/': '홈(전국한탕)',
  '/discover': '탕방',
  '/users/:username': '공개 프로필',
  '/explore/saunas/:id': '목욕탕 상세',
  '/explore/saunas/:id/compare': '평면도 비교',
  '/explore/saunas/:id/edit': '장소 정보 수정',
  '/explore/plans/:id': '공개 평면도',
  '/auth/login': '로그인',
  '/auth/signup': '회원가입',
  '/my': 'MY',
  '/my/map': '내 지도',
  '/my/saunas/:id': '내 장소 상세',
  '/my/collection': '한탕 도감',
  '/my/wishlist': '한탕 계획',
  '/my/plans': '내 평면도',
  '/my/calendar': '캘린더',
  '/my/statistics': '한탕결산',
  '/my/settings': '설정',
  '/my/profile': '프로필 편집',
  '/my/privacy': '공개 설정',
  '/my/reviews': '내 한줄평',
  '/my/import': '기록 가져오기',
  '/my/locations': '위치 일괄 등록',
  '/visits/new': '한탕 완료 기록',
  '/visits/:id/edit': '기록 수정',
  '/editor/new': '평면도 새로 만들기',
  '/editor/:id': '평면도 편집',
  '/saunas/new': '목욕탕 등록',
  '/not_found': '없는 화면',
};
