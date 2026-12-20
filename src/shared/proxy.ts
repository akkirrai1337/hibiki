// The proxy Settings > Network takes as one address: "http://host:port", "https://host:port" or
// "socks5://host:port", with an optional "user:password@" before the host. Everything that applies a
// proxy (Chromium, Node's undici, the APK host's JVM, the phone's OkHttp and WebView) reads it through here.

export interface ProxyEndpoint {
  scheme: "http" | "https" | "socks5";
  host: string;
  port: number;
  username: string;
  password: string;
}

/** The parsed proxy, or null for an empty or malformed address. */
export function parseProxy(value: string): ProxyEndpoint | null {
  const text = value.trim();
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const scheme = url.protocol === "http:" ? "http" : url.protocol === "https:" ? "https" : url.protocol === "socks5:" || url.protocol === "socks:" ? "socks5" : null;
  // URL drops a port that is the scheme's default ("https://h:443"); it was still written out.
  const port = url.port ? Number(url.port) : Number(/:(\d+)\/?$/.exec(text)?.[1]);
  if (!scheme || !url.hostname || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  if ((url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) return null;
  try {
    return { scheme, host: url.hostname, port, username: decodeURIComponent(url.username), password: decodeURIComponent(url.password) };
  } catch {
    return null;
  }
}

/** True for an address the settings may keep: empty (no proxy) or one that parses. */
export function isValidProxy(value: string): boolean {
  return value.trim() === "" || parseProxy(value) !== null;
}

/** "scheme://host:port" without the credentials, in the form Chromium's proxy rules and the native sides take. */
export function proxyAddress(proxy: ProxyEndpoint): string {
  const host = proxy.host.includes(":") && !proxy.host.startsWith("[") ? `[${proxy.host}]` : proxy.host;
  return `${proxy.scheme}://${host}:${proxy.port}`;
}

/** The address with its password taken out (the login stays), for what leaves the machine: a backup file. Unchanged when there is no password or it does not parse. */
export function proxyWithoutPassword(value: string): string {
  const proxy = parseProxy(value);
  if (!proxy?.password) return value;
  return proxyAddress(proxy).replace("://", `://${encodeURIComponent(proxy.username)}@`);
}
