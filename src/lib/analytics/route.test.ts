import { describe, expect, it } from 'vitest';
import { routePattern } from './route';

describe('routePattern', () => {
  it('ID·사용자 이름·쿼리를 남기지 않는다', () => {
    expect(routePattern('/explore/saunas/3f2a-uuid')).toBe('/explore/saunas/:id');
    expect(routePattern('/users/hong_gildong')).toBe('/users/:username');
    expect(routePattern('/my/saunas/abc')).toBe('/my/saunas/:id');
    expect(routePattern('/visits/xyz/edit')).toBe('/visits/:id/edit');
    expect(routePattern('/editor/plan-1')).toBe('/editor/:id');
  });
  it('고정 화면은 그대로, 끝 슬래시는 무시', () => {
    expect(routePattern('/')).toBe('/');
    expect(routePattern('/my/settings/')).toBe('/my/settings');
    expect(routePattern('/auth/signup')).toBe('/auth/signup');
    expect(routePattern('/editor/new')).toBe('/editor/new');
  });
  it('관리자 화면·넘김 화면은 기록하지 않고, 모르는 주소는 /not_found', () => {
    expect(routePattern('/admin/analytics')).toBeNull();
    expect(routePattern('/explore')).toBeNull();
    expect(routePattern('/something/else')).toBe('/not_found');
  });
  it('모든 결과가 DB 규칙(영문 소문자·숫자·/:_-, 60자 이내)을 지킨다', () => {
    for (const p of ['/', '/discover', '/users/a', '/explore/saunas/a/compare', '/my/statistics', '/x/y/z']) {
      const r = routePattern(p)!;
      expect(r).toMatch(/^\/[a-z0-9/:_-]*$/);
      expect(r.length).toBeLessThanOrEqual(60);
    }
  });
});
