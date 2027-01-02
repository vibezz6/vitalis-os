'use client';

import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { useOSActions, useOSData, useOSMeta } from '@/components/OSProvider';
import { ScratchpadPanel } from '@/components/today/ScratchpadPanel';
import { CARD_CLASS, FOCUS_CLASS, SECONDARY_PILL_CLASS, TITLE_CLASS } from '@/components/ui/tokens';
import { MarkdownPreview } from '@/components/vault/MarkdownPreview';
import { VaultBacklinksPanel } from '@/components/vault/VaultBacklinksPanel';
import { SavedLinksPanel } from '@/features/journal/SavedLinksPanel';

const CodeMirrorVaultEditor = dynamic(
  () => import('@/components/vault/CodeMirrorVaultEditor'),
  {
    ssr: false,
    loading: () => (
      <div className="h-60 animate-pulse rounded-xl border border-outline-subtle bg-surface-container-low" />
    ),
  },
);

export default function VaultPage() {
  const router = useRouter();
  const { data } = useOSData();
  const { loading, error } = useOSMeta();
  const { refresh, saveScratchpad } = useOSActions();
  const [editorMode, setEditorMode] = useState<'plain' | 'cm6' | 'preview'>('plain');
  const [cmDraft, setCmDraft] = useState<string | null>(null);
  const [savingCm, setSavingCm] = useState(false);

  const serverMarkdown = data?.scratchpad?.body ?? '';
  const activeMarkdown = cmDraft ?? serverMarkdown;

  const linkTargets = useMemo(() => {
    if (!data) return [];
    const seen = new Set<string>();
    const list: string[] = [];
    const add = (val: string) => {
      const clean = val.trim();
      if (!clean || seen.has(clean.toLowerCase())) return;
      seen.add(clean.toLowerCase());
      list.push(clean);
    };
    for (const item of data.vaultItems) add(item.title);
    for (const goal of data.goals) add(goal.title);
    for (const entry of data.dailyEntries.slice(0, 30)) add(entry.day_date);
    return list;
  }, [data]);

  async function saveMarkdownBuffer(next: string) {
    setSavingCm(true);
    try {
      await saveScratchpad(next);
      setCmDraft(null);
    } finally {
      setSavingCm(false);
    }
  }

  function handleOpenWikilink(target: string) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(target)) {
      router.push(`/journal?date=${target}`);
      return;
    }
    const matchingDay = data?.dailyEntries.find((e) => e.day_date === target);
    if (matchingDay) {
      router.push(`/journal?date=${matchingDay.day_date}`);
    }
  }

  return (
    <AppShell>
      {loading && !data ? (
        <div role="status" className="mt-4 h-72 animate-pulse rounded-2xl border border-outline-subtle bg-surface">
          <span className="sr-only">Loading Scratchpad &amp; Links…</span>
        </div>
      ) : data ? (
        <div className="flex flex-col gap-6 pt-1">
          <header className="flex flex-wrap items-end justify-between gap-3 border-b border-outline-subtle pb-4">
            <div>
              <h1 className="font-headline text-[26px] leading-[32px] text-on-surface">
                Scratchpad &amp; Vault
              </h1>
              <p className="mt-1 font-body text-[13px] text-on-surface-muted">
                Fast working memory — plain capture, lazy CodeMirror 6 live-preview Markdown with [[wikilinks]], and saved references.
              </p>
            </div>
            <div className="flex items-center gap-1 rounded-full border border-outline-subtle bg-surface-container-low p-1">
              {(
                [
                  { id: 'plain', label: 'Quick Pad' },
                  { id: 'cm6', label: 'Markdown Studio' },
                  { id: 'preview', label: 'Preview' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={editorMode === tab.id}
                  onClick={() => setEditorMode(tab.id)}
                  className={`inline-flex min-h-8 items-center rounded-full px-3 font-body text-[12px] transition-colors ${FOCUS_CLASS} ${
                    editorMode === tab.id
                      ? 'bg-surface-container-high text-on-surface'
                      : 'text-on-surface-muted hover:text-on-surface'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </header>

          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
            <div className="flex min-w-0 flex-col gap-4 lg:col-span-5">
              {editorMode === 'plain' ? (
                <ScratchpadPanel />
              ) : editorMode === 'cm6' ? (
                <section className={CARD_CLASS}>
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h2 className={TITLE_CLASS}>Vault Markdown (CodeMirror 6)</h2>
                    <button
                      type="button"
                      disabled={savingCm || activeMarkdown === serverMarkdown}
                      onClick={() => void saveMarkdownBuffer(activeMarkdown)}
                      className={SECONDARY_PILL_CLASS}
                    >
                      {savingCm ? 'Saving…' : activeMarkdown === serverMarkdown ? 'Saved' : 'Save Markdown'}
                    </button>
                  </div>
                  <CodeMirrorVaultEditor
                    docKey="vault-scratchpad"
                    value={activeMarkdown}
                    linkTargets={linkTargets}
                    onChange={(next) => setCmDraft(next)}
                    onOpenWikilink={handleOpenWikilink}
                  />
                </section>
              ) : (
                <section className={CARD_CLASS}>
                  <h2 className={`${TITLE_CLASS} mb-3`}>Rendered Preview</h2>
                  <MarkdownPreview content={activeMarkdown} />
                </section>
              )}

              <VaultBacklinksPanel data={data} activeMarkdown={activeMarkdown} />
            </div>

            <div className="min-w-0 lg:col-span-7">
              <SavedLinksPanel />
            </div>
          </div>
        </div>
      ) : (
        <div className={`${CARD_CLASS} mx-auto mt-10 max-w-md items-center text-center`}>
          <p role="alert" className="font-body text-[14px] text-on-surface-variant">
            {error ?? 'Scratchpad & Links are temporarily unavailable.'}
          </p>
          <button type="button" onClick={() => void refresh()} className={SECONDARY_PILL_CLASS}>
            Try again
          </button>
        </div>
      )}
    </AppShell>
  );
}
