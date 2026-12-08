import { ButtonLink, EmptyState } from '@/components/ui';
import { Logo } from '@/components/layout/AppShell';

export function NotFoundPage() {
  return <EmptyState className="py-24" title="페이지를 찾을 수 없습니다" body="주소가 바뀌었거나 삭제된 페이지입니다." action={<ButtonLink to="/explore">탐색으로 가기</ButtonLink>} />;
}

/** Shown when Supabase isn't configured and local mode is disabled. */
export function SetupRequiredPage() {
  return (
    <div className="mx-auto max-w-lg px-6 py-20">
      <Logo />
      <h1 className="display mt-8 text-[26px]">서버 연결 설정이 필요합니다</h1>
      <p className="mt-3 text-[14px] leading-relaxed text-mute">
        이 배포에는 Supabase 연결 정보가 없습니다. 배포 환경 변수에 <code>VITE_SUPABASE_URL</code>과 <code>VITE_SUPABASE_ANON_KEY</code>를 설정한 뒤 다시 배포해 주세요. 서비스 역할 키는 절대 넣지 마세요.
      </p>
      <p className="mt-3 text-[14px] text-mute">설정 방법은 저장소의 docs/SETUP.md에 있습니다.</p>
    </div>
  );
}
