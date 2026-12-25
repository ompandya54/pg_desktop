// Mirrors shop_provider.dart.
import { create } from "zustand";
import { api } from "../services/api";
import { syncDesktopUserOverview } from "../services/sync";
import { useAuthStore } from "./useAuthStore";
import type { ShopProfile } from "../types";

interface ShopState {
  profile: ShopProfile | null;
  logoUrl: string | null;
  load: () => Promise<void>;
  save: (p: ShopProfile) => Promise<ShopProfile>;
  setLogo: (sourcePath: string) => Promise<void>;
  removeLogo: () => Promise<void>;
}

async function loadLogo(p: ShopProfile | null): Promise<string | null> {
  if (p?.logoPath) {
    try {
      return await api.readImage(p.logoPath);
    } catch {
      // Fall back to synced Base64 logo on a new PC.
    }
  }
  return p?.logoBase64 || null;
}

export const useShopStore = create<ShopState>((set, get) => ({
  profile: null,
  logoUrl: null,
  load: async () => {
    const profile = await api.getShopProfile();
    set({ profile, logoUrl: await loadLogo(profile) });
  },
  save: async (p) => {
    const profile = await api.saveShopProfile(p);
    set({ profile, logoUrl: await loadLogo(profile) });
    const user = useAuthStore.getState().user;
    if (user?.uid) {
      void syncDesktopUserOverview({
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        shop: profile,
      });
    }
    return profile;
  },
  setLogo: async (sourcePath) => {
    const current = get().profile;
    if (!current) return;
    const bundle = await api.importImageBundle(sourcePath, "logo");
    await get().save({ ...current, logoPath: bundle.relPath, logoBase64: bundle.imageBase64 });
  },
  removeLogo: async () => {
    const current = get().profile;
    if (!current) return;
    await get().save({ ...current, logoPath: null, logoBase64: "" });
  },
}));
