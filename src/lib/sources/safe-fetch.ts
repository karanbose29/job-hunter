import "server-only";
import dns from "node:dns";
import https from "node:https";
import { BlockList } from "node:net";
import { Readable } from "node:stream";
import { safeFeedUrl } from "@/lib/url";
import type { Fetcher } from "./boards";

const blocked4 = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked4.addSubnet(net, bits, "ipv4");
const global6 = new BlockList();
global6.addSubnet("2000::", 3, "ipv6");
// Inside 2000::/3 but not ordinary public hosts; 6to4 and Teredo can carry a private IPv4 address.
const blocked6 = new BlockList();
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16]] as const) blocked6.addSubnet(net, bits, "ipv6");

/** Whether an address is an ordinary public one: not loopback, private, link-local or reserved. */
export function isPublicAddress(address: string, family: number): boolean {
  if (family === 4) return !blocked4.check(address, "ipv4");
  return global6.check(address, "ipv6") && !blocked6.check(address, "ipv6");
}

type Lookup = NonNullable<https.RequestOptions["lookup"]>;
/** Resolve a name and refuse it if any answer is not public. The connection uses these answers, so they cannot change in between. */
export const publicLookup: Lookup = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, found) => {
    if (err) return callback(err, "", 0);
    if (found.length === 0 || found.some((a) => !isPublicAddress(a.address, a.family))) {
      return callback(new Error("not a public address"), "", 0);
    }
    if (options.all) return (callback as (e: null, a: dns.LookupAddress[]) => void)(null, found);
    callback(null, found[0].address, found[0].family);
  });
};

/** GET an address a candidate gave us. Redirects are returned, not followed. */
export const safeFetch: Fetcher = (url, init) => new Promise((resolve, reject) => {
  const checked = safeFeedUrl(url);
  if (!checked.ok) return reject(new Error(checked.error));
  const req = https.get(checked.url, {
    headers: { ...(init.headers as Record<string, string>), "accept-encoding": "identity" },
    signal: init.signal ?? undefined, lookup: publicLookup, agent: false,
  }, (res) => {
    const status = res.statusCode ?? 502;
    const headers = new Headers();
    for (const k of ["location", "content-type", "content-length"] as const) if (res.headers[k]) headers.set(k, res.headers[k]!);
    if (status < 200 || [204, 205, 304].includes(status)) {
      res.resume();
      return resolve(new Response(null, { status: status < 200 ? 502 : status, headers }));
    }
    resolve(new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, { status, headers }));
  });
  req.on("error", reject);
});
