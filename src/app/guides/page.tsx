import type { Metadata } from 'next';
import { AppShell } from '@/components/AppShell';
import { GuidesReader } from '@/features/guides/GuidesReader';

export const metadata: Metadata = {
  title: 'Guides · MalexOS',
  description: 'Visual walkthroughs, daily workflows, and keyboard shortcuts for MalexOS.',
};

export default function GuidesPage() {
  return (
    <AppShell maxWidthClass="max-w-[1040px]">
      <GuidesReader />
    </AppShell>
  );
}
