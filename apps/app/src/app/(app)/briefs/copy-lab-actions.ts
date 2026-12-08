"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireEditor } from "@/server/org";
import { GuardrailError } from "@/server/guardrails";
import { CopyLabError, pickCopyWinner, runCopyTest, saveChallengerAsConcept } from "@/server/copy-lab";

function labPath(briefId: string, conceptId: string) {
  return `/briefs/${briefId}/copy-lab/${conceptId}`;
}

/** Copy lab → "Write challengers": one run of the text model, saved as a test. */
export async function runCopyTestAction(briefId: string, conceptId: string, formData: FormData) {
  const ctx = await requireEditor();
  const focus = String(formData.get("focus") ?? "").trim();
  let error: string | null = null;
  try {
    await runCopyTest({ orgId: ctx.org.id, userId: ctx.viewer.userId, conceptId, focus });
  } catch (err) {
    if (err instanceof GuardrailError || err instanceof CopyLabError) error = err.message;
    else if (err instanceof Error && /credits/i.test(err.message)) error = err.message;
    else throw err;
  }
  revalidatePath(labPath(briefId, conceptId));
  revalidatePath(`/briefs/${briefId}`);
  if (error) redirect(`${labPath(briefId, conceptId)}?error=${encodeURIComponent(error.slice(0, 200))}`);
  redirect(`${labPath(briefId, conceptId)}?ok=run`);
}

/** Copy lab → "Pick winner" on one version (A keeps the control). */
export async function pickCopyWinnerAction(testId: string, key: string) {
  const ctx = await requireEditor();
  const { briefId, conceptId } = await pickCopyWinner({ orgId: ctx.org.id, userId: ctx.viewer.userId, testId, key });
  revalidatePath(labPath(briefId, conceptId));
  revalidatePath(`/briefs/${briefId}`);
  redirect(`${labPath(briefId, conceptId)}?ok=winner`);
}

/** Copy lab → "Save as new idea" on a challenger. */
export async function saveChallengerAction(testId: string, key: string, sourceConceptId: string) {
  const ctx = await requireEditor();
  const { briefId } = await saveChallengerAsConcept({ orgId: ctx.org.id, userId: ctx.viewer.userId, testId, key });
  revalidatePath(`/briefs/${briefId}`);
  revalidatePath(labPath(briefId, sourceConceptId));
  redirect(`${labPath(briefId, sourceConceptId)}?ok=saved`);
}
