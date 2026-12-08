import { useState } from 'react';
import { api } from '@/lib/api';
import { REPORT_REASONS, SUGGESTION_FIELDS, OPERATING_LABEL, type ReportReason, type ReportTarget, type Sauna, type SuggestionField } from '@/lib/types';
import { Button, Field, Input, Notice, Select, Sheet, Textarea } from '@/components/ui';
import { toast } from '@/stores/toast';

export function ReportSheet({ open, onClose, target, targetId, title }: { open: boolean; onClose: () => void; target: ReportTarget; targetId: string; title?: string }) {
  const [reason, setReason] = useState<ReportReason>('inaccurate');
  const [detail, setDetail] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await api.report(target, targetId, reason, detail.trim() || null);
      toast.show('신고가 접수되었습니다. 검토 후 처리됩니다.');
      setDetail('');
      onClose();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const reasons = (Object.keys(REPORT_REASONS) as ReportReason[]).filter((r) => (target === 'sauna' ? true : r !== 'closed' && r !== 'duplicate'));
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title ?? '신고하기'}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            취소
          </Button>
          <Button variant="primary" loading={busy} onClick={submit}>
            신고
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="사유" htmlFor="rep-reason">
          <Select id="rep-reason" value={reason} onChange={(e) => setReason(e.target.value as ReportReason)}>
            {reasons.map((r) => (
              <option key={r} value={r}>
                {REPORT_REASONS[r]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="자세한 내용" htmlFor="rep-detail" optional>
          <Textarea id="rep-detail" value={detail} maxLength={1000} onChange={(e) => setDetail(e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}

export function SuggestSheet({ open, onClose, sauna }: { open: boolean; onClose: () => void; sauna: Sauna }) {
  const [values, setValues] = useState<Partial<Record<SuggestionField, string>>>({});
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const changes = Object.fromEntries(Object.entries(values).filter(([k, v]) => v !== undefined && v.trim() !== '' && v.trim() !== ((sauna as unknown as Record<string, string | null>)[k] ?? '')));
  const submit = async () => {
    setBusy(true);
    try {
      await api.suggest(sauna.id, changes, note.trim() || null);
      toast.show('수정 제안을 보냈습니다. 검토 후 반영됩니다.');
      setValues({});
      setNote('');
      onClose();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="정보 수정 제안"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            취소
          </Button>
          <Button variant="primary" loading={busy} disabled={Object.keys(changes).length === 0} onClick={submit}>
            제안 보내기
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Notice>바꾸고 싶은 항목만 입력하세요. 확인한 정보만 적어 주세요.</Notice>
        {(Object.keys(SUGGESTION_FIELDS) as SuggestionField[]).map((f) =>
          f === 'operating_status' ? (
            <Field key={f} label={SUGGESTION_FIELDS[f]} htmlFor={`sg-${f}`} optional>
              <Select id={`sg-${f}`} value={values[f] ?? ''} onChange={(e) => setValues({ ...values, [f]: e.target.value })}>
                <option value="">변경 없음 (현재: {OPERATING_LABEL[sauna.operating_status]})</option>
                {Object.entries(OPERATING_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </Field>
          ) : (
            <Field key={f} label={SUGGESTION_FIELDS[f]} htmlFor={`sg-${f}`} optional>
              <Input id={`sg-${f}`} value={values[f] ?? ''} placeholder={((sauna as unknown as Record<string, string | null>)[f] as string | null) ?? '미등록'} onChange={(e) => setValues({ ...values, [f]: e.target.value })} />
            </Field>
          ),
        )}
        <Field label="근거·메모" htmlFor="sg-note" optional>
          <Textarea id="sg-note" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="예: 2026년 12월 방문 시 확인" />
        </Field>
      </div>
    </Sheet>
  );
}
