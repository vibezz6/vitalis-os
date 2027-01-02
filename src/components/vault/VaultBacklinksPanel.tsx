'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import { Link2 } from 'lucide-react';
import type { OSPayload } from '@/types/os';

export interface BacklinkRef {
  id: string;
  label: string;
  source: string;
  href: string;
}

export function extractWikilinks(markdown: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of markdown.matchAll(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g)) {
    const target = m[1].trim();
    const key = target.toLowerCase();
    if (!target || seen.has(key)) continue;
    seen.add(key);
    out.push(target);
  }
  return out;
}

export function VaultBacklinksPanel({
  data,
  activeMarkdown,
}: {
  data: OSPayload;
  activeMarkdown: string;
}) {
  const { outgoing, incoming } = useMemo(() => {
    const outLinks = extractWikilinks(activeMarkdown).map<BacklinkRef>((target) => {
      const lower = target.toLowerCase();
      const matchingVault = data.vaultItems.find((v) => v.title.toLowerCase() === lower);
      const matchingJournal = /^\d{4}-\d{2}-\d{2}$/.test(target)
        ? target
        : data.dailyEntries.find((e) => e.day_date === target)?.day_date;
      return {
        id: `out:${lower}`,
        label: target,
        source: matchingVault ? 'Vault' : matchingJournal ? 'Journal' : 'Note',
        href: matchingJournal ? `/journal?date=${matchingJournal}` : '/vault',
      };
    });

    const inc: BacklinkRef[] = [];
    for (const entry of data.dailyEntries.slice(0, 60)) {
      const links = extractWikilinks(
        `${entry.journal_markdown}\n${entry.quick_notes.map((n) => n.text).join('\n')}`,
      );
      for (const link of links) {
        inc.push({
          id: `in:${entry.day_date}:${link.toLowerCase()}`,
          label: `[[${link}]]`,
          source: `Journal · ${entry.day_date}`,
          href: `/journal?date=${entry.day_date}`,
        });
      }
    }
    return { outgoing: outLinks, incoming: inc.slice(0, 12) };
  }, [activeMarkdown, data.dailyEntries, data.vaultItems]);

  if (outgoing.length === 0 && incoming.length === 0) return null;

  return (
    <details className="obsidian-disclosure rounded-xl border border-outline-subtle bg-surface-container-low px-3.5 py-2">
      <summary className="flex min-h-9 cursor-pointer items-center gap-2 font-body text-[12px] font-medium text-on-surface-muted">
        <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
        Linked &amp; Backlinked Notes ({outgoing.length + incoming.length})
      </summary>
      <div className="mt-2 flex flex-wrap gap-1.5 pb-1">
        {outgoing.map((item) => (
          <Link
            key={item.id}
            href={item.href}
            className="inline-flex items-center gap-1.5 rounded-full border border-outline-subtle bg-surface px-2.5 py-1 font-body text-[12px] text-on-surface hover:border-outline"
          >
            <span>{item.label}</span>
            <span className="font-mono text-[10px] text-on-surface-muted">{item.source}</span>
          </Link>
        ))}
        {incoming.map((item) => (
          <Link
            key={item.id}
            href={item.href}
            className="inline-flex items-center gap-1.5 rounded-full border border-outline-subtle bg-surface px-2.5 py-1 font-body text-[12px] text-on-surface-variant hover:border-outline hover:text-on-surface"
          >
            <span>{item.label}</span>
            <span className="font-mono text-[10px] text-on-surface-muted">{item.source}</span>
          </Link>
        ))}
      </div>
    </details>
  );
}
