import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, screen } from "electron";

// The window's size and place between launches, in a file of its own next to the user's data:
// createWindow runs before the renderer - where every other preference lives in localStorage -
// exists. Same reasoning (and shape) as hardwareAcceleration.ts.
//
// Damage is never fatal: a missing or broken file just means the default 1280x800 window, and a
// position saved on a monitor that is no longer attached is dropped so the window cannot open
// off screen.
const FILE_NAME = "window-state.json";
const DEFAULT_SIZE = { width: 1280, height: 800 };
/** Matches the BrowserWindow options in main/index.ts - a saved window is never smaller than that. */
const MIN_SIZE = { width: 960, height: 600 };

export interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized?: boolean;
}

interface Area { x: number; y: number; width: number; height: number }

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** Null for anything that is not at least a sane width/height pair. */
export function parseWindowState(raw: string): WindowState | null {
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (!isNumber(value.width) || !isNumber(value.height)) return null;
    const state: WindowState = { width: Math.round(value.width), height: Math.round(value.height) };
    if (isNumber(value.x) && isNumber(value.y)) {
      state.x = Math.round(value.x);
      state.y = Math.round(value.y);
    }
    if (value.maximized === true) state.maximized = true;
    return state;
  } catch {
    return null;
  }
}

/**
 * Fits a saved state to the displays that exist now: the size is clamped to what a screen can
 * hold, and a position that no longer overlaps any display is dropped (Electron then centers the
 * window). Null state gives the default size, centered.
 */
export function fitWindowState(state: WindowState | null, workAreas: Area[]): WindowState {
  const widest = workAreas.length ? Math.max(...workAreas.map((area) => area.width)) : DEFAULT_SIZE.width;
  const tallest = workAreas.length ? Math.max(...workAreas.map((area) => area.height)) : DEFAULT_SIZE.height;
  const width = Math.min(Math.max(state?.width ?? DEFAULT_SIZE.width, MIN_SIZE.width), widest);
  const height = Math.min(Math.max(state?.height ?? DEFAULT_SIZE.height, MIN_SIZE.height), tallest);
  const fitted: WindowState = { width, height, ...(state?.maximized ? { maximized: true } : {}) };
  if (state?.x === undefined || state.y === undefined) return fitted;
  const x = state.x;
  const y = state.y;
  const visible = workAreas.some((area) =>
    x < area.x + area.width && x + width > area.x && y < area.y + area.height && y + height > area.y);
  if (visible) {
    fitted.x = x;
    fitted.y = y;
  }
  return fitted;
}

const filePath = (): string => path.join(app.getPath("userData"), FILE_NAME);

export function loadWindowState(): WindowState | null {
  let state: WindowState | null = null;
  try {
    state = parseWindowState(fs.readFileSync(filePath(), "utf8"));
  } catch {
    state = null;
  }
  return fitWindowState(state, screen.getAllDisplays().map((display) => display.workArea));
}

/** Records the normal (un-maximized) bounds plus whether the window was maximized, so restoring
 *  it later brings back both the geometry and the maximized state. */
export function saveWindowState(window: BrowserWindow): void {
  try {
    const state: WindowState = { ...window.getNormalBounds(), maximized: window.isMaximized() };
    fs.writeFileSync(filePath(), JSON.stringify(state));
  } catch {
    // Never worth failing a close over.
  }
}
