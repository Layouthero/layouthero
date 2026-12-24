// X.16: a recipe is a command a person wants to repeat with two saved models. It lives in this browser,
// outside every project: no key, no address, no layer and no content of a document, only the ids of the
// saved profiles. A person sees and deletes each one in Explore.
import * as React from "react";
import { redactSecretString } from "@layouthero/provider";
import { safeStorageGet, safeStorageRemove, safeStorageSet } from "../preferences.ts";

export const AI_RECIPES_KEY = "layouthero:ai-recipes-v1";
export const MAX_RECIPES = 30;
export const MAX_RECIPE_NAME = 80;
export const MAX_RECIPE_COMMAND = 4_000;
export const MAX_COMPARISON_ATTEMPTS = 5;
export const MAX_COMPARISON_SECONDS = 600;

export interface AiRecipe {
  id: string;
  name: string;
  command: string;
  /** Saved profiles; the address and the key stay with them. */
  profileIds: [string, string];
  attempts: number;
  answerTokens: number;
  timeoutSeconds: number;
}

const listeners = new Set<() => void>();
const EMPTY: AiRecipe[] = [];
let cache: { raw: string | null; recipes: AiRecipe[] } | null = null;

const whole = (value: unknown, max: number): value is number => Number.isSafeInteger(value) && (value as number) >= 1 && (value as number) <= max;
const text = (value: unknown, max: number): value is string => typeof value === "string" && value.trim() !== "" && value.length <= max;

/** Only the known fields are kept, so nothing else can travel in a recipe. Null: not a usable recipe. */
function sanitize(value: unknown): AiRecipe | null {
  if (typeof value !== "object" || value === null) return null;
  const { id, name, command, profileIds, attempts, answerTokens, timeoutSeconds } = value as Partial<AiRecipe>;
  if (!text(id, 100) || !text(name, MAX_RECIPE_NAME) || !text(command, MAX_RECIPE_COMMAND)) return null;
  if (!Array.isArray(profileIds) || profileIds.length !== 2 || !profileIds.every((entry) => text(entry, 200))) return null;
  if (!whole(attempts, MAX_COMPARISON_ATTEMPTS) || !whole(answerTokens, Number.MAX_SAFE_INTEGER) || !whole(timeoutSeconds, MAX_COMPARISON_SECONDS)) return null;
  return { id, name: name.trim(), command: command.trim(), profileIds: [profileIds[0], profileIds[1]], attempts, answerTokens, timeoutSeconds };
}

export function readAiRecipes(): AiRecipe[] {
  const raw = safeStorageGet(AI_RECIPES_KEY);
  if (cache && cache.raw === raw) return cache.recipes;
  let stored: unknown = null;
  try {
    stored = raw ? JSON.parse(raw) : null;
  } catch {
    /* unreadable: no recipes */
  }
  const recipes = Array.isArray(stored) ? stored.flatMap((entry) => sanitize(entry) ?? []) : EMPTY;
  cache = { raw, recipes };
  return recipes;
}

function write(recipes: AiRecipe[]): boolean {
  if (recipes.length === 0) safeStorageRemove(AI_RECIPES_KEY);
  else safeStorageSet(AI_RECIPES_KEY, JSON.stringify(recipes));
  cache = null;
  for (const listener of [...listeners]) listener();
  return readAiRecipes().length === recipes.length;
}

export type SaveRecipeResult = { ok: true; recipe: AiRecipe } | { ok: false; reason: "invalid" | "secret" | "too_many" | "storage" };

/** A recipe with the same name is replaced. */
export function saveAiRecipe(input: Omit<AiRecipe, "id">): SaveRecipeResult {
  const recipe = sanitize({ ...input, id: `recipe-${globalThis.crypto.randomUUID().slice(0, 8)}` });
  if (!recipe) return { ok: false, reason: "invalid" };
  if ([recipe.name, recipe.command].some((value) => redactSecretString(value) !== value)) return { ok: false, reason: "secret" };
  const kept = readAiRecipes().filter((entry) => entry.name !== recipe.name);
  if (kept.length >= MAX_RECIPES) return { ok: false, reason: "too_many" };
  return write([...kept, recipe]) ? { ok: true, recipe } : { ok: false, reason: "storage" };
}

export function deleteAiRecipe(id: string): void {
  write(readAiRecipes().filter((entry) => entry.id !== id));
}

export function useAiRecipes(): AiRecipe[] {
  return React.useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      window.addEventListener("storage", listener);
      return () => {
        listeners.delete(listener);
        window.removeEventListener("storage", listener);
      };
    },
    readAiRecipes,
    () => EMPTY,
  );
}
