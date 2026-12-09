import type { PlanData } from './floorplan/types';

/** 사우나·층별 공동 도면(서버 sauna_floor_plans). 누구나 읽고, 로그인 사용자가 내 작업본을 올려 고칩니다. */
export interface SharedPlan {
  id: string;
  sauna_id: string;
  floor: string;
  title: string;
  canvas_data: PlanData;
  /** 올릴 때마다 1씩 오르는 판 번호 */
  version: number;
  created_at: string;
  updated_at: string;
  created_by_name: string | null;
  updated_by_name: string | null;
}

export interface RecentSharedPlan extends SharedPlan {
  sauna: { id: string; name: string; category: string | null } | null;
}

export interface UploadSharedResult {
  shared_plan_id: string;
  version: number;
  /** 바뀐 내용이 없으면 null(기록을 남기지 않음) */
  revision_id: string | null;
  created: boolean;
}

export type SharedRevisionKind = 'create' | 'edit' | 'revert' | 'import';

export const SHARED_REVISION_LABEL: Record<SharedRevisionKind, string> = {
  create: '처음 올림',
  edit: '수정',
  revert: '되돌리기',
  import: '기존 공개 도면 이관',
};

/** 관리자 전용 변경 기록 */
export interface SharedPlanRevision {
  id: string;
  version: number;
  kind: SharedRevisionKind;
  editor_id: string | null;
  editor_name: string | null;
  editor_username: string | null;
  editor_is_admin: boolean;
  object_count: number;
  before_title: string | null;
  after_title: string;
  reverts_revision_id: string | null;
  reverted_at: string | null;
  created_at: string;
}

/** 층 이름 정렬: B2, B1, 1F, 2F … 그 밖의 이름은 뒤에 가나다순 */
export function compareFloors(a: string, b: string): number {
  const rank = (f: string) => {
    const m = /^B(\d+)$/i.exec(f.trim());
    if (m) return -Number(m[1]);
    const n = /^(\d+)\s*F$/i.exec(f.trim());
    return n ? Number(n[1]) : 1000;
  };
  return rank(a) - rank(b) || a.localeCompare(b, 'ko');
}
