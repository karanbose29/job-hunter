import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { demoEmbedUrl, storeUrl } from "@/lib/extension-page";

describe("the /extension page settings", () => {
  it("embeds only a Supademo walkthrough, as its embed link", () => {
    expect(demoEmbedUrl("https://app.supademo.com/demo/cmabc123xyz")).toBe("https://app.supademo.com/embed/cmabc123xyz");
    expect(demoEmbedUrl(" https://app.supademo.com/embed/cmabc123xyz?v=1 ")).toBe("https://app.supademo.com/embed/cmabc123xyz");
    for (const bad of [undefined, "", "not a url", "http://app.supademo.com/demo/cmabc123xyz", "https://evil.example/demo/cmabc123xyz",
      "https://app.supademo.com.evil.example/demo/cmabc123xyz", "https://app.supademo.com/demo/../../x", "javascript:alert(1)"]) {
      expect(demoEmbedUrl(bad)).toBeNull();
    }
  });

  it("links the store only once it is marked live", () => {
    const id = "hdfcmifclapncflgkkhphjpmgfkgaicf";
    expect(storeUrl(id, undefined)).toBeNull();
    expect(storeUrl(id, "1")).toBe(`https://chromewebstore.google.com/detail/${id}`);
    expect(storeUrl("bad", "1")).toBeNull();
  });
});

describe("the beta download", () => {
  it("is built into public/ with the dev key, so its id is the one the server accepts", () => {
    execFileSync("node", ["scripts/pack-extension.mjs", "--beta", "--public"]);
    const zip = unzipSync(readFileSync("public/downloads/job-hunter-extension.zip"));
    const built = JSON.parse(new TextDecoder().decode(zip["manifest.json"]));
    const source = JSON.parse(readFileSync("extension/manifest.json", "utf8"));
    expect(built.key).toBe(source.key);
    expect(built.version).toBe(source.version);
    expect(built.host_permissions).toEqual(["https://job-hunter.tech/*"]);
  });
});
