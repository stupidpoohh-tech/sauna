/**
 * Personal import of legacy visit notes or CSV. Parse → preview → import (idempotent RPC).
 * Imported data belongs only to the signed-in user; nothing is added to the public directory.
 */
import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { FileUp } from 'lucide-react';
import { api } from '@/lib/api';
import { useMyAtlas, useMyMutation } from '@/hooks/useAtlas';
import { analyzeImport, buildImportPayload, hashPayload, parseImportInput, type ExistingPlaceInfo } from '@/lib/domain/importParser';
import { formatDotDate } from '@/lib/domain/dates';
import type { ImportResult } from '@/lib/types';
import { Button, ButtonLink, ErrorState, Field, LoadingBlock, Notice, PageHeader, Segmented, Stat, Textarea } from '@/components/ui';

const SAMPLE = `스파레이 260117 260131
보석한증막 260110
라성사우나
리코브 261213`;

export function ImportPage() {
  const { atlas, isLoading, error, refetch } = useMyAtlas();
  const [text, setText] = useState('');
  const [format, setFormat] = useState<'auto' | 'text' | 'csv'>('auto');
  const [skipExisting, setSkipExisting] = useState(true);
  const [collapseRepeats, setCollapseRepeats] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const existing = useMemo<ExistingPlaceInfo[]>(
    () =>
      atlas?.summaries.map((s) => ({
        userPlaceId: s.place.id,
        name: s.name,
        visitDates: atlas.data.visits.filter((v) => v.user_place_id === s.place.id).map((v) => v.visit_date),
        hasActiveWishlist: Boolean(s.wishlist),
        locationConfirmed: s.hasLocation,
      })) ?? [],
    [atlas],
  );
  const parsed = useMemo(() => (text.trim() && atlas ? parseImportInput(text, atlas.today, format) : null), [text, format, atlas]);
  const analysis = useMemo(() => (parsed ? analyzeImport(parsed, existing) : null), [parsed, existing]);
  const payload = useMemo(() => (parsed && analysis ? buildImportPayload(parsed, analysis, { skipExisting, collapseRepeats }) : null), [parsed, analysis, skipExisting, collapseRepeats]);
  const toImport = payload?.reduce((s, p) => s + p.visits.length, 0) ?? 0;
  const plannedToImport = payload?.reduce((s, p) => s + p.planned.length, 0) ?? 0;

  const run = useMyMutation(
    async () => {
      const hash = await hashPayload(payload!);
      return api.importRecords(hash, payload!);
    },
    {
      success: (r) => (r.status === 'already_imported' ? '이미 가져온 내용입니다. 변경 사항이 없습니다.' : '가져오기를 완료했습니다.'),
      onSuccess: (r) => setResult(r),
    },
  );

  if (isLoading) return <LoadingBlock className="h-full" />;
  if (error) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (!atlas) return null;

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    const t = await f.text();
    setText(t);
    if (/\.csv$/i.test(f.name)) setFormat('csv');
    setResult(null);
  };

  if (result)
    return (
      <div className="mx-auto max-w-2xl px-5 pb-10 lg:px-8">
        <PageHeader eyebrow="Import" title="가져오기 결과" className="px-0 lg:px-0" />
        <div className="grid grid-cols-3 gap-4" data-testid="import-result" data-status={result.status}>
          <Stat label="추가된 방문" value={result.visits ?? 0} />
          <Stat label="추가된 한탕 계획" value={result.planned ?? 0} />
          <Stat label="새 장소" value={result.places ?? 0} />
        </div>
        {(result.skipped ?? 0) > 0 && <p className="mt-3 text-[13px] text-mute">이미 있던 기록 {result.skipped}건은 건너뛰었습니다.</p>}
        <Notice tone="warn" className="mt-6" title="위치 확인이 필요합니다">
          가져온 장소는 위치가 확인되지 않은 개인 장소로 만들어지며, 지도에는 표시되지 않습니다. 각 장소 화면에서 ‘위치 확인’을 눌러 공용 사우나와 연결하면 지도에 나타납니다.
        </Notice>
        <div className="mt-6 flex flex-wrap gap-2">
          <ButtonLink to="/my/collection" variant="primary">
            컬렉션 보기
          </ButtonLink>
          <ButtonLink to="/my/statistics">통계 보기</ButtonLink>
          <Button variant="ghost" onClick={() => (setResult(null), setText(''))}>
            더 가져오기
          </Button>
        </div>
      </div>
    );

  return (
    <div className="mx-auto max-w-3xl px-5 pb-10 lg:px-8">
      <PageHeader eyebrow="Import" title="기록 가져오기" className="px-0 lg:px-0" />
      <p className="text-[14px] text-mute">
        메모장에 적어 둔 방문 기록이나 CSV 파일을 내 계정으로 가져옵니다. 가져온 기록은 나에게만 보이며, 공용 사우나 목록에는 추가되지 않습니다.
      </p>
      <div className="mt-5 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            size="sm"
            value={format}
            onChange={setFormat}
            options={[
              { value: 'auto', label: '자동 인식' },
              { value: 'text', label: '메모 형식' },
              { value: 'csv', label: 'CSV' },
            ]}
          />
          <input ref={fileRef} type="file" accept=".csv,.txt,text/csv,text/plain" hidden onChange={(e) => onFile(e.target.files?.[0])} data-testid="import-file" />
          <Button size="sm" onClick={() => fileRef.current?.click()}>
            <FileUp className="size-4" /> 파일 선택
          </Button>
          {!text && (
            <button type="button" className="text-[13px] text-pine" onClick={() => setText(SAMPLE)}>
              예시 넣어 보기
            </button>
          )}
        </div>
        <Field label="기록 붙여넣기" htmlFor="import-text">
          <Textarea id="import-text" value={text} onChange={(e) => (setText(e.target.value), setResult(null))} rows={10} className="font-mono text-[13px]" placeholder={'장소명 YYMMDD YYMMDD …\n예) 스파레이 260117 260131'} data-testid="import-text" />
        </Field>
        <details className="text-[13px] text-mute">
          <summary className="cursor-pointer">입력 형식 안내</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>한 줄에 장소 하나: 장소 이름 뒤에 방문 날짜를 공백으로 구분해 적습니다.</li>
            <li>날짜는 YYMMDD(260117 → 2026-01-17), YYYYMMDD, YYYY-MM-DD, YYYY.MM.DD를 인식합니다.</li>
            <li>오늘 이후 날짜는 한탕 계획으로 등록되며 방문 횟수에 포함되지 않습니다.</li>
            <li>날짜 없이 이름만 적으면 방문 0회인 장소로 추가됩니다.</li>
            <li>CSV는 name(장소명), date(방문일), status(completed/planned), rating, amount, memo 열을 인식합니다.</li>
          </ul>
        </details>
      </div>

      {parsed && analysis && (
        <section className="mt-8" data-testid="import-preview">
          <h2 className="mb-3 text-[15px] font-semibold">미리보기</h2>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="장소" value={analysis.placeCount} testId="preview-places" />
            <Stat label="방문 기록" value={analysis.visitCount} testId="preview-visits" />
            <Stat label="한탕 계획" value={analysis.plannedCount} testId="preview-planned" />
            <Stat label="방문한 장소" value={parsed.places.filter((p) => p.visits.length > 0).length} testId="preview-visited-places" />
          </div>
          {Object.keys(analysis.yearCounts).length > 0 && (
            <p className="mt-3 text-[13px] text-mute num" data-testid="preview-years">
              {Object.entries(analysis.yearCounts)
                .sort()
                .map(([y, n]) => `${y}년 ${n}회`)
                .join(' · ')}
            </p>
          )}

          {analysis.invalid.length > 0 && (
            <Notice tone="error" className="mt-4" title={`인식하지 못한 날짜 ${analysis.invalid.length}개`}>
              <ul className="mt-1 space-y-0.5">
                {analysis.invalid.map((i, n) => (
                  <li key={n}>
                    {i.line}번째 줄 {i.name} — ‘{i.token}’
                  </li>
                ))}
              </ul>
              <p className="mt-1">이 날짜는 제외하고 가져옵니다. 고치려면 위 입력을 수정하세요.</p>
            </Notice>
          )}
          {parsed.ignoredLines.length > 0 && <p className="mt-3 text-[12px] text-mute">빈 줄·해석할 수 없는 줄 {parsed.ignoredLines.length}개는 제외했습니다.</p>}

          {analysis.duplicates.length > 0 && (
            <div className="mt-4 rounded-md border border-line bg-surface p-3 text-[13px]">
              <p className="font-medium">중복 가능성</p>
              <ul className="mt-1 space-y-0.5 text-mute">
                {analysis.duplicates.map((d, n) => (
                  <li key={n} className="num">
                    {d.name} {formatDotDate(d.date)} — {d.kind === 'repeat_in_input' ? `입력에 ${d.count}번 있음` : `이미 ${d.count}건 기록됨`}
                  </li>
                ))}
              </ul>
              <div className="mt-2 space-y-1">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={skipExisting} onChange={(e) => setSkipExisting(e.target.checked)} className="accent-pine" />
                  이미 기록된 같은 날짜의 방문은 건너뛰기
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={collapseRepeats} onChange={(e) => setCollapseRepeats(e.target.checked)} className="accent-pine" />
                  입력 안에서 같은 날 반복된 방문은 하나로 합치기
                </label>
              </div>
            </div>
          )}

          <div className="mt-5 overflow-hidden rounded-md border border-line">
            <table className="w-full text-[13px]">
              <thead className="bg-paper/70 text-left text-[12px] text-mute">
                <tr>
                  <th className="px-3 py-2 font-normal">장소</th>
                  <th className="px-3 py-2 text-right font-normal">방문</th>
                  <th className="px-3 py-2 font-normal">최근 / 예정</th>
                  <th className="px-3 py-2 font-normal">연결</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line" data-testid="preview-rows">
                {parsed.places.map((p) => {
                  const match = analysis.matchedPlaces[p.key];
                  const last = p.visits.map((v) => v.date).sort().at(-1);
                  return (
                    <tr key={p.key}>
                      <td className="px-3 py-2 font-medium">{p.name}</td>
                      <td className="px-3 py-2 text-right num">{p.visits.length}</td>
                      <td className="px-3 py-2 text-mute num">
                        {last ? formatDotDate(last) : '—'}
                        {p.planned.length > 0 && <span className="ml-1 text-[#8a6a3a]">예정 {formatDotDate(p.planned[0].date)}</span>}
                      </td>
                      <td className="px-3 py-2 text-[12px] text-mute">{match ? (match.locationConfirmed ? '기존 장소' : '기존 장소 · 위치 미확인') : '새 개인 장소'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {analysis.needsLocation.length > 0 && (
            <p className="mt-3 text-[12px] text-mute">
              위치가 확인되지 않은 장소 {analysis.needsLocation.length}곳은 지도에 표시되지 않습니다. 가져온 뒤 장소 화면에서 위치를 확인하세요. 임의 좌표는 만들지 않습니다.
            </p>
          )}

          <div className="sticky bottom-[calc(var(--nav-h,0px)+12px)] mt-6 flex items-center justify-between gap-3 rounded-md border border-line bg-surface/95 p-3 backdrop-blur">
            <p className="text-[13px] num">
              방문 {toImport}건 · 예정 {plannedToImport}건 · 장소 {payload?.length ?? 0}곳
            </p>
            <Button variant="primary" disabled={!payload || payload.length === 0} loading={run.isPending} onClick={() => run.mutate(undefined)} data-testid="import-run">
              가져오기
            </Button>
          </div>
          <p className="mt-2 text-[12px] text-mute">같은 내용을 다시 가져와도 기록이 중복되지 않습니다. 실패하면 아무것도 저장되지 않습니다.</p>
        </section>
      )}
      <p className="mt-8 text-[12px] text-mute">
        내보내기는 <Link to="/my/settings" className="text-pine">설정</Link>에서 할 수 있습니다.
      </p>
    </div>
  );
}
