import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, screen } from "electron";

// The window's size and place between launches, in a file of its own next to the user's data:
// createWindow runs before the renderer - where every other preference lives in localStorage -
// exists. Same reasoning (and shape) as hardwareAcceleration.ts.
//
// Damage is never fatal: a missing or broken file just means the default 1280x800 window, and a
// position saved on a monitor that is no longer attached is dropped so the window cannot open
// off screen. `enabled` is Settings > Desktop's switch; with it off the file is left alone and the
// window opens at the default size.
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

export interface SavedWindow {
  enabled: boolean;
  bounds: WindowState | null;
}

interface Area { x: number; y: number; width: number; height: number }

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** Null for anything that is not at least a sane width/height pair. */
function parseBounds(value: Record<string, unknown>): WindowState | null {
  if (!isNumber(value.width) || !isNumber(value.height)) return null;
  const state: WindowState = { width: Math.round(value.width), height: Math.round(value.height) };
  if (isNumber(value.x) && isNumber(value.y)) {
    state.x = Math.round(value.x);
    state.y = Math.round(value.y);
  }
  if (value.maximized === true) state.maximized = true;
  return state;
}

/**
 * Reads the file's two parts. A file written before the switch existed was just the bounds, with
 * no wrapper - those still load, with remembering on.
 */
export function parseSavedWindow(raw: string): SavedWindow {
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (value.bounds !== undefined) {
      return { enabled: value.enabled !== false, bounds: value.bounds && typeof value.bounds === "object" ? parseBounds(value.bounds as Record<string, unknown>) : null };
    }
    return { enabled: true, bounds: parseBounds(value) };
  } catch {
    return { enabled: true, bounds: null };
  }
}

/**
 * Fits saved bounds to the displays that exist now: the size is clamped to what a screen can
 * hold, and a position that no longer overlaps any display is dropped (Electron then centres the
 * window).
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
  const visible = workAreas.some((area) => {
    const visibleWidth = Math.min(x + width, area.x + area.width) - Math.max(x, area.x);
    const visibleTitleBar = Math.min(y + 40, area.y + area.height) - Math.max(y, area.y);
    return visibleWidth >= Math.min(120, width, area.width)
      && visibleTitleBar >= Math.min(24, area.height);
  });
  if (visible) {
    fitted.x = x;
    fitted.y = y;
  }
  return fitted;
}

const filePath = (): string => path.join(app.getPath("userData"), FILE_NAME);

function readSavedWindow(): SavedWindow {
  try {
    return parseSavedWindow(fs.readFileSync(filePath(), "utf8"));
  } catch {
    return { enabled: true, bounds: null };
  }
}

/** What createWindow restores: the switch, and bounds already fitted to this machine's screens. */
export function loadWindowState(): SavedWindow {
  const saved = readSavedWindow();
  return { enabled: saved.enabled, bounds: fitWindowState(saved.bounds, screen.getAllDisplays().map((display) => display.workArea)) };
}

/** Records the normal (un-maximized) bounds plus whether the window was maximized, so restoring
 *  it later brings back both the geometry and the maximized state. Does nothing while the switch
 *  is off: the last remembered geometry then survives until remembering is turned back on. */
export function saveWindowState(window: BrowserWindow): void {
  try {
    const saved = readSavedWindow();
    if (!saved.enabled) return;
    const bounds: WindowState = { ...window.getNormalBounds(), maximized: window.isMaximized() };
    fs.writeFileSync(filePath(), JSON.stringify({ enabled: true, bounds }));
  } catch {
    // Never worth failing a close over.
  }
}

export function isRememberWindowEnabled(): boolean {
  return readSavedWindow().enabled;
}

export function setRememberWindowEnabled(enabled: boolean): void {
  const saved = readSavedWindow();
  fs.writeFileSync(filePath(), JSON.stringify({ enabled, bounds: saved.bounds }));
}
