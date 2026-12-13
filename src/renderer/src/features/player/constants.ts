// Numbers shared by more than one place in the player (keyboard, mouse hold, wheel).

// Shared by the space-bar hold and the mouse-hold handlers - same threshold and speed, so
// holding the left button reads exactly like holding space.
export const HOLD_TO_FAST_FORWARD_MS = 350;
export const FAST_FORWARD_SPEED = 2;
/** Left/right arrows. */
export const SEEK_STEP_SECONDS = 5;
/** Up/down arrows and the mouse wheel. */
export const VOLUME_STEP = 0.05;
/** How long the controls bar stays up after the last input while playing. */
export const CONTROLS_HIDE_DELAY_MS = 3000;
/** Presses in the same direction within this window add up into one seek overlay (and, on the phone, one seek). */
export const SEEK_ACCUMULATION_WINDOW_MS = 700;
/** How long the centre play/pause flash lasts. */
export const FLASH_DURATION_MS = 550;
