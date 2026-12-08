"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireEditor } from "@/server/org";
import { GuardrailError } from "@/server/guardrails";
import { TeardownError, deleteTeardown, runTeardown } from "@/server/teardowns";

export type TeardownFormState = { error: string | null };

/** /teardowns form: analyse a pasted competitor ad, then open the result. */
export async function createTeardownAction(_prev: TeardownFormState, formData: FormData): Promise<TeardownFormState> {
  const ctx = await requireEditor();
  if (!ctx.brand) return { error: "Add a brand first: the teardown writes counter-angles for it." };
  let id: string;
  try {
    id = await runTeardown({
      orgId: ctx.org.id,
      userId: ctx.viewer.userId,
      brandId: ctx.brand.id,
      adText: String(formData.get("adText") ?? ""),
      competitor: String(formData.get("competitor") ?? ""),
      platform: String(formData.get("platform") ?? ""),
      url: String(formData.get("url") ?? ""),
    });
  } catch (err) {
    if (err instanceof TeardownError || err instanceof GuardrailError) return { error: err.message };
    if (err instanceof Error && /credits/i.test(err.message)) return { error: err.message };
    throw err;
  }
  revalidatePath("/teardowns");
  redirect(`/teardowns/${id}`);
}

/** Teardown page → Delete. */
export async function deleteTeardownAction(id: string) {
  const ctx = await requireEditor();
  await deleteTeardown(ctx.org.id, ctx.viewer.userId, id);
  revalidatePath("/teardowns");
  redirect("/teardowns?deleted=1");
}
