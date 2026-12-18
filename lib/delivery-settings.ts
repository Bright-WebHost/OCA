import "server-only";
import { readFile, writeFile, mkdir, rename } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { client, cloud } from "./store";
import type { DeliveryRules } from "./ordering";
const defaults: DeliveryRules = {
  pincodes: [],
  fee: 35,
  minimum: 150,
  freeAt: 499,
};
const bucket = "restaurant-settings";
const settingCache = new Map<string, { at: number; value: unknown }>();
export async function readSetting<T>(file: string, defaults: T): Promise<T> {
  const hit = settingCache.get(file);
  if (hit && Date.now() - hit.at < 30_000) return hit.value as T;
  const localFile = ".local/" + file;
  if (!cloud) {
    try {
      const parsed = JSON.parse(await readFile(localFile, "utf8")) as T;
      settingCache.set(file, { at: Date.now(), value: parsed });
      return parsed;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return defaults;
      throw error;
    }
  }
  const { data, error } = await client().storage.from(bucket).download(file);
  if (error) {
    return defaults;
  }
  const parsed = JSON.parse(await data.text()) as T;
  settingCache.set(file, { at: Date.now(), value: parsed });
  return parsed;
}
export async function writeSetting(file: string, rules: unknown) {
  settingCache.delete(file);
  const localFile = ".local/" + file;
  const json = JSON.stringify(rules);
  if (!cloud) {
    await mkdir(".local", { recursive: true });
    const path = localFile + randomUUID();
    await writeFile(path, json);
    await rename(path, localFile);
    return;
  }
  const storage = client().storage;
  const { error } = await storage.createBucket(bucket, { public: false });
  if (error && !/already exists|duplicate/i.test(error.message)) throw error;
  const save = await storage
    .from(bucket)
    .upload(file, json, {
      upsert: true,
      contentType: "application/json",
      cacheControl: "0",
    });
  if (save.error) throw save.error;
}

export function getRules() {
  return readSetting("delivery.json", defaults);
}
export function setRules(rules: DeliveryRules) {
  return writeSetting("delivery.json", rules);
}
