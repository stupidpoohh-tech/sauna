import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, House, LogOut, MapPinned, Send, Upload } from 'lucide-react';
import { api } from '@/lib/api';
import { config } from '@/lib/config';
import { useMyAtlas } from '@/hooks/useAtlas';
import { useAuth } from '@/stores/auth';
import { toast } from '@/stores/toast';
import { CATEGORY_LABEL } from '@/lib/types';
import { Button, ButtonLink, ConfirmDialog, Field, Input, LoadingBlock, Notice, PageHeader, Segmented, Textarea } from '@/components/ui';
import { FEEDBACK_CATEGORY_LABEL, type FeedbackCategory } from '@/lib/analytics/types';

function download(name: string, mime: string, body: string) {
  const blob = new Blob([body], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function SettingsPage() {
  const user = useAuth((s) => s.user);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { atlas } = useMyAtlas();
  const profile = useQuery({ queryKey: ['profile', user?.id], queryFn: () => api.getMyProfile(), enabled: Boolean(user) });
  const [name, setName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteText, setDeleteText] = useState('');
  const [deleting, setDeleting] = useState(false);

  if (profile.isLoading) return <LoadingBlock className="h-full" />;
  const currentName = name ?? profile.data?.display_name ?? '';

  const saveName = async () => {
    setSaving(true);
    try {
      await api.updateDisplayName(currentName.trim());
      await qc.invalidateQueries({ queryKey: ['profile'] });
      toast.show('표시 이름을 저장했습니다.');
      setName(null);
    } catch (e) {
      toast.error(e);
    } finally {
      setSaving(false);
    }
  };

  const exportJson = () => {
    if (!atlas) return;
    const body = JSON.stringify({ exported_at: new Date().toISOString(), format: 'sauna-atlas/1', ...atlas.data }, null, 2);
    download(`sauna-atlas-${atlas.today}.json`, 'application/json', body);
  };
  const exportCsv = () => {
    if (!atlas) return;
    const rows = [['name', 'date', 'status', 'rating', 'amount', 'memo', 'category', 'address']];
    for (const v of atlas.data.visits.slice().sort((a, b) => a.visit_date.localeCompare(b.visit_date))) {
      const s = atlas.byPlaceId.get(v.user_place_id);
      rows.push([s?.name ?? '', v.visit_date, 'completed', v.rating?.toString() ?? '', v.amount?.toString() ?? '', v.memo ?? '', s?.category ? CATEGORY_LABEL[s.category] : '', s?.address ?? '']);
    }
    for (const w of atlas.data.wishlists.filter((x) => x.status === 'planned' && x.planned_date)) {
      const s = atlas.byPlaceId.get(w.user_place_id);
      rows.push([s?.name ?? '', w.planned_date!, 'planned', '', '', w.memo ?? '', s?.category ? CATEGORY_LABEL[s.category] : '', s?.address ?? '']);
    }
    download(`sauna-atlas-visits-${atlas.today}.csv`, 'text/csv;charset=utf-8', '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\n'));
  };

  const signOut = async () => {
    await api.signOut();
    qc.clear();
    navigate('/');
  };

  const deleteAccount = async () => {
    setDeleting(true);
    try {
      await api.deleteAccount();
      qc.clear();
      toast.show('계정과 개인 기록을 삭제했습니다.');
      navigate('/');
    } catch (e) {
      toast.error(e);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl px-5 pb-12 lg:px-8">
      <PageHeader eyebrow="Settings" title="설정" className="px-0 lg:px-0" />

      <section className="border-b border-line pb-6">
        <h2 className="mb-3 text-[15px] font-semibold">계정</h2>
        {config.mode === 'local' ? (
          <Notice tone="warn">이 브라우저에만 저장되는 체험 모드입니다. 브라우저 데이터를 지우면 기록이 사라지니 내보내기로 보관하세요.</Notice>
        ) : (
          <p className="text-[14px] text-mute">{user?.email}</p>
        )}
        <div className="mt-4 flex items-end gap-2">
          <div className="flex-1"><Field label="표시 이름" htmlFor="display-name">
            <Input id="display-name" value={currentName} maxLength={40} onChange={(e) => setName(e.target.value)} /></Field></div>
          <Button onClick={saveName} loading={saving} disabled={!currentName.trim() || currentName === profile.data?.display_name}>
            저장
          </Button>
        </div>
        <p className="mt-1.5 text-[12px] text-mute">공개한 평면도와 리뷰에 이 이름이 표시됩니다.</p>
      </section>

      <section className="border-b border-line py-6">
        <h2 className="mb-1 text-[15px] font-semibold">데이터</h2>
        <p className="mb-3 text-[13px] text-mute">방문 기록, 한탕 계획, 평면도를 파일로 받거나 다른 기록을 가져올 수 있습니다.</p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={exportJson} disabled={!atlas}>
            <Download className="size-4" /> 전체 내보내기 (JSON)
          </Button>
          <Button onClick={exportCsv} disabled={!atlas}>
            <Download className="size-4" /> 방문 기록 (CSV)
          </Button>
          <ButtonLink to="/my/import">
            <Upload className="size-4" /> 가져오기
          </ButtonLink>
          <ButtonLink to="/my/locations">
            <MapPinned className="size-4" /> 미확인 장소 위치 등록
          </ButtonLink>
        </div>
      </section>

      <section className="border-b border-line py-6">
        <h2 className="mb-1 text-[15px] font-semibold">개인정보</h2>
        <ul className="list-disc space-y-1 pl-5 text-[13px] text-mute">
          <li>방문 기록, 메모, 금액, 만족도, 한탕 계획은 나만 볼 수 있습니다.</li>
          <li>평면도는 직접 ‘공개’한 경우에만 공개 스냅샷이 만들어지며, 개인 메모와 만족도는 포함되지 않습니다.</li>
          <li>사진은 업로드하거나 저장하지 않습니다.</li>
          <li>서비스 개선을 위해 화면 이동과 기능 사용 횟수를 계정과 연결하지 않고 집계합니다. 검색어, 메모, 기록 내용, 금액, 평점은 집계에 포함하지 않습니다.</li>
          <li>평점·한줄평 공개는 기본으로 켜져 있으며, 개인정보 공개 설정에서 끌 수 있습니다.</li>
        </ul>
        <div className="mt-3" data-testid="settings-privacy-link">
          <ButtonLink to="/my/privacy">개인정보 공개 설정</ButtonLink>
        </div>
      </section>

      <FeedbackSection />

      <section className="py-6">
        <div className="flex flex-wrap gap-2">
          {config.mode !== 'local' && (
            <Button onClick={signOut}>
              <LogOut className="size-4" /> 로그아웃
            </Button>
          )}
          <Button variant="danger" onClick={() => setDeleteOpen(true)}>
            {config.mode === 'local' ? '체험 데이터 모두 삭제' : '계정 삭제'}
          </Button>
        </div>
      </section>

      <a href="https://dada-town.com/" className="inline-flex items-center gap-2 py-3 text-[13px] text-mute hover:text-pine"><House size={15} aria-hidden="true" /> 만든 사람 · 다다타운</a>

      <ConfirmDialog
        open={deleteOpen}
        onClose={() => (setDeleteOpen(false), setDeleteText(''))}
        title={config.mode === 'local' ? '체험 데이터를 모두 삭제할까요?' : '계정을 삭제할까요?'}
        body={
          <div className="space-y-3">
            <p>방문 기록, 한탕 계획, 평면도, 리뷰가 모두 삭제되며 되돌릴 수 없습니다. 공개한 평면도도 함께 내려갑니다. 필요하면 먼저 내보내기로 보관하세요.</p>
            <Field label="확인을 위해 ‘삭제’를 입력하세요" htmlFor="del-confirm">
              <Input id="del-confirm" value={deleteText} onChange={(e) => setDeleteText(e.target.value)} />
            </Field>
          </div>
        }
        confirmLabel="영구 삭제"
        danger
        loading={deleting}
        onConfirm={() => deleteText.trim() === '삭제' && deleteAccount()}
      />
    </div>
  );
}

const FEEDBACK_MAX = 1000;

/** 개발자에게 하고 싶은 말: 관리자 분석 대시보드의 "받은 의견"에서 확인합니다. */
function FeedbackSection() {
  const [category, setCategory] = useState<FeedbackCategory>('idea');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const text = message.trim();

  const send = async () => {
    setSending(true);
    try {
      await api.sendFeedback(category, text);
      setMessage('');
      setSent(true);
      toast.show('보내 주셔서 감사합니다. 개발자가 확인합니다.');
    } catch (e) {
      toast.error(e);
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="border-b border-line py-6" data-testid="feedback-section">
      <h2 className="mb-1 text-[15px] font-semibold">개발자에게 하고 싶은 말</h2>
      <p className="mb-3 text-[13px] text-mute">기능 제안, 오류, 응원 모두 좋습니다. 보낸 내용은 관리자만 볼 수 있으며, 답장은 드리지 못할 수 있습니다.</p>
      <Segmented size="sm" ariaLabel="종류" value={category} onChange={setCategory}
        options={(Object.keys(FEEDBACK_CATEGORY_LABEL) as FeedbackCategory[]).map((k) => ({ value: k, label: FEEDBACK_CATEGORY_LABEL[k] }))} />
      <div className="mt-3">
        <Field label="내용" htmlFor="feedback-message" hint={`${text.length}/${FEEDBACK_MAX}자 · 하루 5건까지`}>
          <Textarea id="feedback-message" rows={4} maxLength={FEEDBACK_MAX} value={message} placeholder="한탕주의보에 바라는 점을 적어 주세요."
            onChange={(e) => (setMessage(e.target.value), setSent(false))} data-testid="feedback-message" />
        </Field>
      </div>
      <div className="mt-2 flex items-center gap-3">
        <Button onClick={send} loading={sending} disabled={text.length < 2} data-testid="feedback-send">
          <Send className="size-4" /> 보내기
        </Button>
        {sent && <span className="text-[13px] text-pine" role="status">보냈습니다.</span>}
      </div>
    </section>
  );
}
