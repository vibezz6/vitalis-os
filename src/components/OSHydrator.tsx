'use client';

import { useEffect } from 'react';
import { useOSActions } from '@/components/OSProvider';
import type { OSPayload } from '@/types/os';

export function OSHydrator({ initialData }: { initialData: OSPayload | null }) {
  const { hydrateInitialData } = useOSActions();

  useEffect(() => {
    hydrateInitialData(initialData);
  }, [hydrateInitialData, initialData]);

  return null;
}
