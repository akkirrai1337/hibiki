// The one request hook per session that browser resolves share: it records media requests and their
// headers for whichever resolve owns the window, and cancels what that resolve blocks.

// Electron permits one onBeforeRequest listener per session, and these hidden windows share the
// app's default session (same as browserFetchHost.ts's pooled windows) so a challenge solved there
// still applies here. One dispatcher is installed per session and captures are routed by
// webContents id - installing a listener per resolve let two simultaneous player/download resolves
// overwrite each other, and either one's cleanup then removed the other's listener as well.
//
// Installed once and left in place, never torn down between resolves. Swapping a webRequest
// listener in or out rebuilds the session's request proxy, and requests already in flight through
// it can die with net::ERR_FAILED - which on this session means the segments of whatever is
// playing, since a resolve for a newly picked dub overlaps the stream still running. Leaving it
// installed costs a map lookup per request, against a proxy playerHeaders.ts keeps on this session
// permanently anyway.
//
// The handler also decides whether a request is allowed to go out at all, which is what makes the
// referring-page load below cheap - see loadRefererDocument.
/** Whether `url`'s host is one of `blockHosts` or a subdomain of one (see BrowserResolverPayload). */
export function isBlockedHost(url: string, blockHosts: readonly string[]): boolean {
  if (blockHosts.length === 0) return false;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return blockHosts.some((blocked) => host === blocked || host.endsWith(`.${blocked}`));
}

type RequestHandler = (details: Electron.OnBeforeRequestListenerDetails) => { cancel: boolean };
type SentHeadersHandler = (details: Electron.OnSendHeadersListenerDetails) => void;

const networkCaptureByWebContents = new Map<number, RequestHandler>();
const sentHeadersCaptureByWebContents = new Map<number, SentHeadersHandler>();
const hookedSessions = new WeakSet<Electron.Session>();

export function addNetworkCapture(
  session: Electron.Session,
  webContentsId: number,
  handler: RequestHandler,
  sentHeadersHandler: SentHeadersHandler,
): void {
  networkCaptureByWebContents.set(webContentsId, handler);
  sentHeadersCaptureByWebContents.set(webContentsId, sentHeadersHandler);
  if (hookedSessions.has(session)) return;
  hookedSessions.add(session);
  session.webRequest.onBeforeRequest((details, callback) => {
    const handle = details.webContentsId !== undefined ? networkCaptureByWebContents.get(details.webContentsId) : undefined;
    callback(handle ? handle(details) : {});
  });
  // onBeforeRequest only tells us the URL. By onSendHeaders Chromium has added the Client Hints,
  // Fetch Metadata, cookies and referrer that made the provider page's own request acceptable to
  // its CDN. Preserve that exact successful request identity for the renderer instead of trying
  // to reconstruct an ever-changing browser fingerprint by hand.
  session.webRequest.onSendHeaders((details) => {
    const handle = details.webContentsId !== undefined
      ? sentHeadersCaptureByWebContents.get(details.webContentsId)
      : undefined;
    handle?.(details);
  });
}

export function removeNetworkCapture(webContentsId: number): void {
  networkCaptureByWebContents.delete(webContentsId);
  sentHeadersCaptureByWebContents.delete(webContentsId);
}
