/* The app's background: a setting, so people can make the app their own.

   Every one is solid (rebuilt 2026-10-02): Soft, the default, a calm grey page with white cards; plain
   white; warm paper; five crisp ones that draw lines or a blue band in solid
   colours; and a picture of the person's own. Aura (a blue and violet haze
   in the corners) and its studies are gone: a haze is a see-through tint,
   which the house rule never allows. A setting saved with one of them opens
   on Soft. The picture is scaled down and kept on this computer only,
   beside the settings, never sent anywhere.

   How it reaches the screen: two attributes on <html> that globals.css reads,
   `data-surface` (the cards and greys: soft, paper or clean) and `data-bg`
   (the art drawn on the page), and for a picture the CSS variable
   `--bg-picture`. `applyLook` sets them; main.tsx calls it before the first
   frame so the app never flashes the old look. */

import { thisDevice } from "./tauri";

export type Background = "soft" | "white" | "paper" | "band" | "blueprint" | "dotgrid" | "rings" | "diagonal" | "picture";

/** In the order the picker shows them, the default first. The crisp ones
    (2026-09-29) are pure white with lines, or brand blue at full strength. */
export const BACKGROUNDS: readonly (readonly [Background, string])[] = [
  ["soft", "Soft"],
  ["white", "White"],
  ["paper", "Paper"],
  ["band", "Blue band"],
  ["blueprint", "Blueprint"],
  ["dotgrid", "Dot grid"],
  ["rings", "Rings"],
  ["diagonal", "Diagonal"],
  ["picture", "Your picture"],
];

export const DEFAULT_BACKGROUND: Background = "soft";

export function isBackground(v: unknown): v is Background {
  return typeof v === "string" && BACKGROUNDS.some(([b]) => b === v);
}

/** The crisp backgrounds: drawn on the pure white surface (styles/connect-designs.css). */
const CRISP: readonly Background[] = ["blueprint", "band", "rings", "diagonal", "dotgrid"];

/** The two attributes for a background: the card surface and the art drawn on the page. */
export function lookAttributes(bg: Background): { surface: "soft" | "paper" | "clean"; art?: string } {
  if (bg === "white") return { surface: "clean" };
  if (bg === "paper") return { surface: "paper" };
  if (CRISP.includes(bg)) return { surface: "clean", art: bg };
  if (bg === "picture") return { surface: "soft", art: "picture" };
  return { surface: "soft" };
}

const PICTURE_KEY = "hproxy-checker-background-picture";

export function loadPicture(): string | null {
  try {
    const p = localStorage.getItem(PICTURE_KEY);
    return p && p.startsWith("data:image/") ? p : null;
  } catch {
    return null;
  }
}

/** False when the storage refused it (too big for what is left): the screen says so. */
export function savePicture(dataUrl: string): boolean {
  try {
    localStorage.setItem(PICTURE_KEY, dataUrl);
    return true;
  } catch {
    return false;
  }
}

export function clearPicture(): void {
  try {
    localStorage.removeItem(PICTURE_KEY);
  } catch {
    /* nothing to clear */
  }
}

/** Set the look on <html>. A picture background with no picture saved falls
    back to Soft, so the page is never left bare. */
export function applyLook(bg: Background, picture: string | null, root: HTMLElement = document.documentElement): void {
  const use = bg === "picture" && !picture ? DEFAULT_BACKGROUND : bg;
  const { surface, art } = lookAttributes(use);
  root.dataset.surface = surface;
  if (art) root.dataset.bg = art;
  else delete root.dataset.bg;
  if (use === "picture" && picture) root.style.setProperty("--bg-picture", `url("${picture}")`);
  else root.style.removeProperty("--bg-picture");
}

/** The size a picture is kept at: the longest side at most `max`, never
    enlarged. A 4000 px photo stored whole would not fit beside the settings. */
export function pictureSize(width: number, height: number, max = 1920): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Read an image file, scale it down and encode it as a JPEG data URL. */
export async function fileToPicture(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("That file is not a picture.");
  const bitmap = await createImageBitmap(file);
  const { width, height } = pictureSize(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error(`${thisDevice(true)} could not read the picture.`);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.82);
}
