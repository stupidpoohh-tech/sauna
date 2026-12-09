import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { api } from '@/lib/api';
import { useAuth } from '@/stores/auth';
import { Button, Field, Input, Notice } from '@/components/ui';
import { Logo } from '@/components/layout/AppShell';

function safeNext(next: string | null): string {
  if (!next?.startsWith('/')) return '/';
  try {
    const target = new URL(next, window.location.origin);
    return target.origin === window.location.origin ? target.pathname + target.search + target.hash : '/';
  } catch {
    return '/';
  }
}

function AuthFrame({ title, children, footer }: { title: string; children: React.ReactNode; footer: React.ReactNode }) {
  return (
    <div className="mx-auto flex min-h-full max-w-sm flex-col justify-center px-5 py-10">
      <Logo className="mb-8" />
      <h1 className="text-[22px] font-semibold tracking-tight">{title}</h1>
      <div className="mt-6">{children}</div>
      <div className="mt-6 text-center text-[13px] text-mute">{footer}</div>
    </div>
  );
}

export function LoginPage() {
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const user = useAuth((s) => s.user);
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={next} replace />;
  if (api.mode === 'local')
    return (
      <AuthFrame title="로그인" footer={null}>
        <Notice>로컬 체험 모드에서는 로그인 없이 바로 사용할 수 있습니다. 데이터는 이 브라우저에만 저장됩니다.</Notice>
      </AuthFrame>
    );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.signIn(email.trim(), password);
      navigate(next, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : '로그인하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthFrame
      title="로그인"
      footer={
        <>
          계정이 없나요?{' '}
          <Link className="font-medium text-pine" to={`/auth/signup?next=${encodeURIComponent(next)}`}>
            회원가입
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="이메일" htmlFor="email">
          <Input id="email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </Field>
        <Field label="비밀번호" htmlFor="password">
          <Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        {error && <Notice tone="error">{error}</Notice>}
        <Button type="submit" variant="primary" size="lg" block loading={busy} disabled={!email || !password}>
          로그인
        </Button>
      </form>
    </AuthFrame>
  );
}

export function SignupPage() {
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const user = useAuth((s) => s.user);
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={next} replace />;
  if (api.mode === 'local') return <Navigate to="/my/map" replace />;

  const nameErr = name && name.trim().length > 30 ? '30자 이내로 입력해 주세요.' : null;
  const pwErr = password && password.length < 8 ? '8자 이상 입력해 주세요.' : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || nameErr || pwErr) return;
    setError(null);
    setBusy(true);
    try {
      const r = await api.signUp(email.trim(), password, name.trim());
      if (r.needsConfirmation) setSent(true);
      else navigate(next, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : '가입하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  };

  if (sent)
    return (
      <AuthFrame title="이메일을 확인해 주세요" footer={<Link to="/auth/login" className="text-pine">로그인으로</Link>}>
        <p className="text-[14px] leading-relaxed text-mute">{email}로 인증 메일을 보냈습니다. 메일의 링크를 누른 뒤 로그인해 주세요.</p>
      </AuthFrame>
    );

  return (
    <AuthFrame
      title="회원가입"
      footer={
        <>
          이미 계정이 있나요?{' '}
          <Link className="font-medium text-pine" to={`/auth/login?next=${encodeURIComponent(next)}`}>
            로그인
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="닉네임" htmlFor="name" hint="공개 탕 도면와 평가에 표시됩니다." error={nameErr}>
          <Input id="name" autoComplete="nickname" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} required />
        </Field>
        <Field label="이메일" htmlFor="email" hint="다른 사용자에게 공개되지 않습니다.">
          <Input id="email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </Field>
        <Field label="비밀번호" htmlFor="password" error={pwErr} hint="8자 이상">
          <Input id="password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        <p className="text-[12px] leading-relaxed text-mute" data-testid="signup-privacy-note">
          가입하면 공개 프로필(방문한 목욕탕·횟수·공개 평점·한줄평·공개 도면)과 목욕탕 방문 통계 집계가 켜진 상태로 시작합니다. 방문 날짜·메모·지출은 공개되지 않으며, MY › 공개 설정에서 언제든 끌 수 있습니다.
        </p>
        {error && <Notice tone="error">{error}</Notice>}
        <Button type="submit" variant="primary" size="lg" block loading={busy} disabled={!name.trim() || !email || password.length < 8}>
          가입하기
        </Button>
      </form>
    </AuthFrame>
  );
}
