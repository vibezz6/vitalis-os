import type { Dispatch, SetStateAction } from 'react';
import { createHydrationJournalStudyActions } from '@/lib/os/store/actions/hydration-journal-study';
import { createTasksHabitsActions } from '@/lib/os/store/actions/tasks-habits';
import { createGoalsVaultActions } from '@/lib/os/store/actions/goals-vault';
import { createReviewsLifeActions } from '@/lib/os/store/actions/reviews-life';
import { createFocusActions } from '@/lib/os/store/actions/focus';
import type {
  MutationCountsSetter,
  OSStoreRuntime,
  PendingOverlaySetters,
} from '@/lib/os/store/runtime';
import type { ActiveFocusSession, OSPayload } from '@/types/os';

export interface OSDomainStoreSnapshot {
  data: OSPayload | null;
  serverData: OSPayload | null;
  activeFocus: ActiveFocusSession | null;
  storedFocus: ActiveFocusSession | null;
  pushLogin: () => void;
  refreshOS: (force?: boolean) => Promise<void>;
  markMutated: () => void;
}

export interface OSDomainStoreInit {
  setServerData: Dispatch<SetStateAction<OSPayload | null>>;
  setMutationCounts: MutationCountsSetter;
  setFocusSyncError: Dispatch<SetStateAction<string | null>>;
  overlays: PendingOverlaySetters;
}

export function createOSDomainStore(init: OSDomainStoreInit) {
  let snapshot: OSDomainStoreSnapshot = {
    data: null,
    serverData: null,
    activeFocus: null,
    storedFocus: null,
    pushLogin: () => undefined,
    refreshOS: async () => undefined,
    markMutated: () => undefined,
  };

  let lastServerFocusId: string | null = null;
  let focusLocalDirty = false;
  let focusWriteCount = 0;
  let unconfirmedPutConflict = false;
  let unconfirmedResyncId: string | null = null;

  const runtime: OSStoreRuntime = {
    getData: () => snapshot.data,
    getServerData: () => snapshot.serverData,
    setServerData: init.setServerData,
    setMutationCounts: init.setMutationCounts,
    markMutated: () => snapshot.markMutated(),
    refreshOS: (force?: boolean) => snapshot.refreshOS(force),
    pushLogin: () => snapshot.pushLogin(),
    overlays: init.overlays,
    focus: {
      getActiveFocus: () => snapshot.activeFocus,
      getStoredFocus: () => snapshot.storedFocus,
      getLastServerFocusId: () => lastServerFocusId,
      setLastServerFocusId: (id) => {
        lastServerFocusId = id;
      },
      setFocusLocalDirty: (dirty) => {
        focusLocalDirty = dirty;
      },
      incrementFocusWriteCount: () => {
        focusWriteCount += 1;
      },
      decrementFocusWriteCount: () => {
        focusWriteCount = Math.max(0, focusWriteCount - 1);
      },
      setUnconfirmedPutConflict: (conflict) => {
        unconfirmedPutConflict = conflict;
      },
      setUnconfirmedResyncId: (id) => {
        unconfirmedResyncId = id;
      },
      setFocusSyncError: init.setFocusSyncError,
    },
  };

  const hydrationJournalStudy = createHydrationJournalStudyActions(runtime);
  const tasksHabits = createTasksHabitsActions(runtime);
  const goalsVault = createGoalsVaultActions(runtime);
  const reviewsLife = createReviewsLifeActions(runtime);
  const focus = createFocusActions(runtime, hydrationJournalStudy.logStudySession);

  const actions = {
    ...hydrationJournalStudy,
    ...tasksHabits,
    ...goalsVault,
    ...reviewsLife,
    ...focus,
  };

  return {
    actions,
    syncSnapshot(next: OSDomainStoreSnapshot) {
      snapshot = next;
    },
    getFocusState() {
      return {
        lastServerFocusId,
        focusLocalDirty,
        focusWriteInFlight: focusWriteCount > 0,
        unconfirmedPutConflict,
        unconfirmedResyncId,
      };
    },
    setLastServerFocusId(id: string | null) {
      lastServerFocusId = id;
    },
    setFocusLocalDirty(dirty: boolean) {
      focusLocalDirty = dirty;
    },
    setUnconfirmedPutConflict(conflict: boolean) {
      unconfirmedPutConflict = conflict;
    },
    setUnconfirmedResyncId(id: string | null) {
      unconfirmedResyncId = id;
    },
  };
}
