'use client';

import { useSyncExternalStore } from 'react';
import {
  getCollectionsDisplay,
  getCollectionsDisplayOnServer,
  subscribeCollectionsDisplay,
  type CollectionsDisplay,
} from '@/lib/explorerView';

/** Classic's collections as a tree or as folders and files. */
export function useCollectionsDisplay(): CollectionsDisplay {
  return useSyncExternalStore(subscribeCollectionsDisplay, getCollectionsDisplay, getCollectionsDisplayOnServer);
}
