import { destroyAllLoginWindows, loginViaWebview } from "../../main/extensions/webLogin";
import { solveChallengeInWindow } from "../../main/extensions/challengeWindow";
import { openSiteInWindow } from "../../main/extensions/siteWindow";
import type { BrowserPort } from "../types";

/** BrowserWindows shown to the person: a site's check, a site, a sign-in page. */
export const electronBrowser: BrowserPort = {
  solveChallenge: solveChallengeInWindow,
  openSite: openSiteInWindow,
  login: loginViaWebview,
  dispose() {
    destroyAllLoginWindows();
  },
};
