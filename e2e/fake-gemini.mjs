/**
 * Stands in for Google in browser tests: loaded into the dev server with NODE_OPTIONS, it answers every
 * call to Gemini itself, so no request leaves the machine and nothing is paid for. It "reads" only the
 * invented CV in cv-read-again.spec.ts, by finding its lines in the request. Never loaded by the app.
 */
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (new URL(url, "http://127.0.0.1").hostname !== "generativelanguage.googleapis.com") return real(input, init);
  const sent = String(init?.body ?? "");
  const n = (words) => Number(new RegExp(String.raw`(?:\\n|")(\d+): [^\\]*` + words).exec(sent)?.[1] ?? 0);
  const leaked = /tara|example\.test|90000/i.test(sent);
  const reply = leaked ? { jobs: [] } : {
    headline: "", summary: [], achievements: [], projects: [], education: [n("Synthetic College")], certifications: [], skills: ["SQL", "Excel", "Telepathy"],
    jobs: [
      { head: [n("Harbour Stone"), n("04\\.2020")], title: "Program Manager", employer: "Harbour Stone", from: "04.2020", to: "Present", lines: [n("Opened 12")] },
      { head: [n("Kestrel Lending"), n("07\\.2016")], title: "Analyst", employer: "Kestrel Lending", from: "07.2016", to: "03.2020", lines: [n("Built weekly")] },
      { head: [1], title: "Chief Executive", employer: "Invented Bank", from: "2001", to: "2016", lines: [] },
    ],
  };
  return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 300 }, modelVersion: "stand-in" });
};
