import { expect, it } from "vitest";
import { migrateUiState, useUiStore } from "./uiStore";

it("fills the window by default, also for a profile that saved the old default", () => {
  expect(useUiStore.getState().centeredLayout).toBe(false);
  expect(migrateUiState({ centeredLayout: true, posterSize: 5 }, 2)).toEqual({ centeredLayout: false, posterSize: 5 });
});

it("keeps the choice made since", () => {
  expect(migrateUiState({ centeredLayout: true }, 3)).toEqual({ centeredLayout: true });
});
