"use server";
import { requireUser } from "@/lib/auth";
import { runAction } from "@/lib/action";
import { joinInsiders, leaveInsiders } from "@/lib/services/friend-invites";
import { INSIDER_RUNS } from "@/lib/credits";

// runAction adds ?ok= / ?err= to this path, so it carries no #fragment.
const BACK = "/account#insiders";

export async function joinInsidersAction(fd: FormData) {
  const { supabase, user } = await requireUser();
  let bonusNow = false;
  await runAction(BACK, () => bonusNow
    ? `Welcome to Job Hunter Insiders. Your ${INSIDER_RUNS} extra runs are ready to use.`
    : `Welcome to Job Hunter Insiders. Your ${INSIDER_RUNS} extra runs arrive when this month's free runs are used up.`, async () => {
    ({ bonusNow } = await joinInsiders({ supabase, userId: user.id }, { whatsapp: fd.get("whatsapp"), email: fd.get("email"), agree: fd.get("agree") }));
  });
}

export async function leaveInsidersAction() {
  const { supabase, user } = await requireUser();
  await runAction(BACK, () => "You have left Job Hunter Insiders. Your WhatsApp number and contact email were deleted.", async () => {
    await leaveInsiders({ supabase, userId: user.id });
  });
}
