"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { buildCv, importCvReply, readCvFile, type BuildResult, type BuildRoute } from "@/lib/services/cv-generate";
import { huntFailure } from "@/lib/services/hunt";
import { UserError } from "@/lib/services/types";

export type CvActionResult<T> = { ok: true; value: T } | { ok: false; error: string; status: number };

async function attempt<T>(fn: (c: Parameters<typeof buildCv>[0]) => Promise<T>): Promise<CvActionResult<T>> {
  const { supabase, user } = await requireUser();
  try {
    return { ok: true, value: await fn({ supabase, userId: user.id }) };
  } catch (e) {
    const f = huntFailure(e);
    return { ok: false, error: f.message, status: f.status };
  }
}

/** Build a CV from the form. What was entered is checked again by the service. */
export async function buildCvAction(intake: unknown, route: BuildRoute, agree: boolean): Promise<CvActionResult<BuildResult>> {
  const r = await attempt((c) => buildCv(c, { intake, route: route === "own" || route === "app" ? route : "auto", agree: agree === true }));
  if (r.ok && r.value.status === "built") revalidatePath("/profile");
  return r;
}

export async function importCvReplyAction(intake: unknown, reply: string): Promise<CvActionResult<null>> {
  const r = await attempt(async (c) => {
    await importCvReply(c, { intake, reply: String(reply ?? "") });
    return null;
  });
  if (r.ok) revalidatePath("/profile");
  return r;
}

/** The text of an old CV, for the candidate to look over before anything is built from it. */
export async function readCvFileAction(formData: FormData): Promise<CvActionResult<string>> {
  return attempt((c) => {
    const file = formData.get("cv");
    if (!(file instanceof File)) throw new UserError("Choose a CV file.");
    return readCvFile(c, file);
  });
}
