import { create } from 'zustand';

import { getSiteSettings } from '../api/site-settings';

const storageKey = 'floway-site-settings';

interface SiteSettingsStore {
  // null = not read yet, or the deployment stored no override. Both render the
  // built-in wordmark, so the store never invents a name of its own.
  siteName: string | null;
  announcement: string | null;
  /** Whether the gateway has answered during this page load. */
  loaded: boolean;
  setSiteName: (siteName: string | null) => void;
  setSiteSettings: (settings: { siteName: string | null; announcement: string | null }) => void;
  /** Waits for the gateway only where no earlier page load has kept its answer. */
  load: () => Promise<void>;
}

type SiteSettings = Pick<SiteSettingsStore, 'siteName' | 'announcement'>;

const readStoredSettings = (): SiteSettings | null =>
  JSON.parse(localStorage.getItem(storageKey) ?? 'null') as SiteSettings | null;

let pending: Promise<void> | null = null;

export const useSiteSettingsStore = create<SiteSettingsStore>((set, get) => ({
  siteName: null,
  announcement: null,
  loaded: false,

  setSiteName: siteName => set({ siteName, loaded: true }),
  setSiteSettings: ({ siteName, announcement }) => set({ siteName, announcement, loaded: true }),

  // The name decorates every page, so a failed read leaves the built-in
  // wordmark in place rather than taking the app down with it — that is what a
  // deployment without an override renders anyway. The settings page reads the
  // same endpoint itself, and reports a failure before offering to write,
  // rather than treating it as an unset name.
  load: async () => {
    if (get().loaded) return;
    const stored = readStoredSettings();
    if (stored !== null && pending === null) set(stored);
    pending ??= getSiteSettings()
      .then(result => {
        if (!result.error) {
          set({
            siteName: result.data.site_name,
            announcement: result.data.announcement ?? null,
            loaded: true,
          });
        }
      })
      .finally(() => { pending = null; });
    if (stored === null) await pending;
  },
}));

useSiteSettingsStore.subscribe(({ siteName, announcement, loaded }) => {
  if (loaded) localStorage.setItem(storageKey, JSON.stringify({ siteName, announcement } satisfies SiteSettings));
});
