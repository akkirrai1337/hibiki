/** Where a dialog's scrim, and the dialog centred in it, go on the desktop: the page, below the title
 * bar and right of the sidebar rail - the same area SearchSpotlight dims - so the app chrome stays
 * sharp. A phone has no such chrome around the page: the whole screen. Every such dialog still
 * catches clicks across the whole window, so a click on the chrome closes it the way the scrim does. */
export const PAGE_AREA = "left-[var(--sidebar-width,0px)] right-0 top-10 bottom-0 mobile:inset-0";
