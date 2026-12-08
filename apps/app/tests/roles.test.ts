import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

/**
 * Server actions are POST endpoints. Hiding a button behind `canEdit` only changes the UI, so
 * every action that writes, spends credits or calls a paid provider has to check the role on
 * the server as well. `requireOrg()` answers "which workspace is this?", not "may you write
 * here?" — an action that only calls `requireOrg` is reachable by a read-only member.
 *
 * This test pins that: each write action below must go through `requireEditor()` (or do its own
 * explicit `role === "viewer"` check). It is the regression guard for the CodeCanyon review
 * finding "Read-only members can make changes and spend credits".
 */
const root = fileURLToPath(new URL("../src", import.meta.url));

/** Write actions, by the file that defines them. Add to this list when you add an action. */
const WRITE_ACTIONS: Record<string, string[]> = {
  "app/(app)/briefs/actions.ts": ["createBrief", "generateMoreConcepts", "suggestBriefFields", "setConceptStatus"],
  "app/(app)/briefs/copy-lab-actions.ts": ["runCopyTestAction", "pickCopyWinnerAction", "saveChallengerAction"],
  "app/(app)/teardowns/actions.ts": ["createTeardownAction", "deleteTeardownAction"],
  "app/(app)/videos/actions.ts": ["createVideo", "saveScene", "regenerateSceneAction", "rerunAction"],
  "app/(app)/creatives/actions.ts": ["createCreativeFromConcept", "updateCreativeDocument", "rerender", "regenerateScene"],
  "server/brands.ts": ["createBrand", "saveBrandKit", "importKitFromWebsite"],
  "server/library.ts": ["createProduct", "importProduct", "updateProduct", "redoCutout", "deleteProduct"],
};

/**
 * Deliberately NOT guarded, with the reason. A viewer may change which brand they are looking
 * at: it writes a session preference, not workspace data.
 */
const VIEWER_ALLOWED = new Set(["selectBrand"]);

/** The source of one exported function, from its `export async function` line to column-0 `}`. */
function bodyOf(src: string, name: string): string | null {
  const lines = src.split("\n");
  const start = lines.findIndex((l) => new RegExp(`^export async function ${name}\\b`).test(l));
  if (start === -1) return null;
  const end = lines.findIndex((l, i) => i > start && l === "}");
  return lines.slice(start, end === -1 ? undefined : end + 1).join("\n");
}

test("every write action checks the member's role on the server", () => {
  const missing: string[] = [];
  for (const [file, names] of Object.entries(WRITE_ACTIONS)) {
    const full = path.join(root, file);
    assert.ok(fs.existsSync(full), `${file} is listed here but does not exist; update this test`);
    const src = fs.readFileSync(full, "utf8");
    for (const name of names) {
      const body = bodyOf(src, name);
      if (body === null) {
        missing.push(`${file}: ${name} (not found — renamed or removed?)`);
        continue;
      }
      const guarded = /await requireEditor\(\)/.test(body) || /role === "viewer"/.test(body);
      if (!guarded) missing.push(`${file}: ${name}`);
    }
  }
  assert.deepEqual(missing, [], `these write actions do not check the role:\n  ${missing.join("\n  ")}`);
});

test("requireEditor rejects a viewer and is the helper the actions use", async () => {
  const src = fs.readFileSync(path.join(root, "server/org.ts"), "utf8");
  const body = bodyOf(src, "requireEditor");
  assert.ok(body, "requireEditor must exist in server/org.ts");
  assert.match(body, /role === "viewer"/, "requireEditor must reject the viewer role");
  assert.match(body, /throw new Error/, "requireEditor must throw rather than return a value callers can ignore");
});

test("a viewer can still switch which brand they are looking at", () => {
  const src = fs.readFileSync(path.join(root, "server/brands.ts"), "utf8");
  for (const name of VIEWER_ALLOWED) {
    const body = bodyOf(src, name);
    if (!body) continue;
    assert.ok(
      !/await requireEditor\(\)/.test(body),
      `${name} is a read-only preference; guarding it would stop viewers browsing brands`,
    );
  }
});
