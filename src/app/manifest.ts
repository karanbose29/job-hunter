import type { MetadataRoute } from "next";

/**
 * Lets candidates add Job Hunter to their phone's home screen, and puts it in the phone's Share
 * menu (Android), so a job seen in another app can be sent here in one tap. The shared link and
 * text arrive at /share; nothing is fetched from the other app or site.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Job Hunter",
    short_name: "Job Hunter",
    description: "Your job search, organised: matched jobs, applications and next steps in one private place.",
    id: "/track", // the first start_url: changing this would make phones treat it as another app
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    background_color: "#0E0E10",
    theme_color: "#0E0E10",
    icons: [
      { src: "/app-icon/192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/app-icon/512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/app-icon/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    share_target: { action: "/share", method: "GET", params: { title: "title", text: "text", url: "url" } },
  } as MetadataRoute.Manifest;
}
