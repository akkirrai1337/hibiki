// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { migrateUiState, retryUiSettingsSave, useUiStorageStatus, useUiStore } from "./uiStore";

it("fills the window by default, also for a profile that saved the old default", () => {
  expect(useUiStore.getState().centeredLayout).toBe(false);
  expect(migrateUiState({ centeredLayout: true, posterSize: 5 }, 2)).toEqual({ centeredLayout: false, posterSize: 5 });
});

it("keeps the choice made since", () => {
  expect(migrateUiState({ centeredLayout: true }, 3)).toEqual({ centeredLayout: true });
});

it("keeps temporary settings usable and retries the latest snapshot", () => {
  const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Full", "QuotaExceededError");
  });
  try {
    useUiStore.getState().setDesktopShortcuts(false);
    useUiStore.getState().setCenteredLayout(true);
    expect(useUiStore.getState().desktopShortcuts).toBe(false);
    expect(useUiStorageStatus.getState().pending).toBe(true);
  } finally {
    write.mockRestore();
  }
  retryUiSettingsSave();
  expect(useUiStorageStatus.getState().pending).toBe(false);
  expect(JSON.parse(localStorage.getItem("hibiki-ui") ?? "{}")).toMatchObject({
    state: { desktopShortcuts: false, centeredLayout: true },
  });
});
