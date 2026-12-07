import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import { createClient } from "@supabase/supabase-js";

const url = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "";

const storage = {
  getItem: (itemKey: string) => Platform.OS === "web"
    ? Promise.resolve(globalThis.localStorage?.getItem(itemKey) ?? null)
    : SecureStore.getItemAsync(itemKey),
  setItem: (itemKey: string, value: string) => Platform.OS === "web"
    ? Promise.resolve(globalThis.localStorage?.setItem(itemKey, value))
    : SecureStore.setItemAsync(itemKey, value),
  removeItem: (itemKey: string) => Platform.OS === "web"
    ? Promise.resolve(globalThis.localStorage?.removeItem(itemKey))
    : SecureStore.deleteItemAsync(itemKey),
};

export const supabase = url && key
  ? createClient(url, key, {
      auth: {
        storage,
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: Platform.OS === "web",
      },
    })
  : null;
