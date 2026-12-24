import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("footer gates the community sentence on at least one configured address", () => {
  const source = readFileSync(
    new URL(
      "../packages/ui-scaffold/src/components/footer/footer.ui.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(
    source,
    /props\.telegramUrl \|\| props\.discordUrl \|\| props\.twitterUrl/,
  );
});
