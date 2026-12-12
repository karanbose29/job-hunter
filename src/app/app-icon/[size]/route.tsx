import { ImageResponse } from "next/og";

/** The home-screen icon, drawn at 192 or 512 pixels: "JH" on the accent colour, inside the maskable safe zone. */
export async function GET(_req: Request, { params }: { params: Promise<{ size: string }> }) {
  const { size } = await params;
  const px = size === "512" ? 512 : size === "192" ? 192 : 0;
  if (!px) return new Response("Not found", { status: 404 });
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "#1d4ed8", color: "#ffffff", fontSize: px * 0.36, fontWeight: 700, letterSpacing: -px * 0.01 }}>
        JH
      </div>
    ),
    { width: px, height: px, headers: { "cache-control": "public, max-age=86400" } },
  );
}
