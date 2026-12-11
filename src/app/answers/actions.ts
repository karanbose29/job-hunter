"use server";
import { requireUser } from "@/lib/auth";
import { runAction } from "@/lib/action";
import { addStarterAnswers, deleteAnswer, saveAnswer } from "@/lib/services/prep";

async function ctx() {
  const { supabase, user } = await requireUser();
  return { supabase, userId: user.id };
}
const get = (fd: FormData, k: string) => String(fd.get(k) ?? "");

export async function saveAnswerAction(fd: FormData) {
  const c = await ctx();
  const id = get(fd, "id");
  await runAction("/answers", id ? "Answer saved." : "Answer added.", () => saveAnswer(c, { question: get(fd, "question"), answer: get(fd, "answer") }, id || undefined));
}

export async function deleteAnswerAction(fd: FormData) {
  const c = await ctx();
  await runAction("/answers", "Answer deleted.", () => deleteAnswer(c, get(fd, "id")));
}

export async function starterAnswersAction() {
  const c = await ctx();
  let n = 0;
  await runAction("/answers", () => (n ? `Added ${n} common ${n === 1 ? "question" : "questions"}. Fill in the parts in [brackets].` : "You already have all the common questions."), async () => {
    n = await addStarterAnswers(c);
  });
}
