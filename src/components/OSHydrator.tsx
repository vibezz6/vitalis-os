'use client';

import { useEffect } from 'react';
import { useOS } from '@/components/OSProvider';
import type { OSPayload } from '@/types/os';

export function OSHydrator({ initialData }: { initialData: OSPayload | null }) {
  const { hydrateInitialData } = useOS();

  useEffect(() => {
    hydrateInitialData(initialData);
  }, [hydrateInitialData, initialData]);

  return null;
}
