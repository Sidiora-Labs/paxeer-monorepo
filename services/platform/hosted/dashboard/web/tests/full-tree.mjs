import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, posix, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

async function contract_check_passes_in_the_tree_of_the_image() {
  const root = fileURLToPath(new URL("../../../../../../", import.meta.url));
  const imagePath = "docker/platform-dashboard-web/Dockerfile";
  const image = await readFile(join(root, imagePath), "utf8");
  const ignore = await readFile(join(root, `${imagePath}.dockerignore`), "utf8");
  const rules = ignore.split(/\r?\n/).map((line) => line.trim());
  const admitted = rules
    .filter((line) => line.startsWith("!"))
    .map((line) => line.slice(1).replace(/\/$/, ""));
  const excludedNames = rules
    .filter((line) => line.startsWith("**/"))
    .map((line) => {
      const pattern = line
        .slice(3)
        .split("*")
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join(".*");
      return new RegExp(`^${pattern}$`);
    });
  const lines = image.split(/\r?\n/);
  const firstFrom = lines.findIndex((line) => /^FROM\s/.test(line));
  assert.ok(firstFrom >= 0, `${imagePath} has a first stage`);
  const secondFrom = lines.findIndex(
    (line, index) => index > firstFrom && /^FROM\s/.test(line),
  );
  const stage = lines.slice(firstFrom, secondFrom < 0 ? undefined : secondFrom);
  const workdir = stage
    .find((line) => /^WORKDIR\s/.test(line))
    ?.match(/^WORKDIR\s+(\/\S+)\s*$/)?.[1];
  assert.ok(workdir, `${imagePath} first stage has an absolute working directory`);

  const tree = await mkdtemp(join(tmpdir(), "dashboard-image-tree-"));
  try {
    for (const [index, line] of stage.entries()) {
      if (!/^COPY\s/.test(line)) continue;
      const location = `${imagePath}:${firstFrom + index + 1}: ${line}`;
      const words = line.trim().split(/\s+/).slice(1);
      assert.ok(
        !words.some((word) => word.startsWith("--")),
        `${location}: COPY options are unsupported`,
      );
      assert.ok(words.length >= 2, `${location}: COPY has sources and a target`);
      const target = words.pop();
      for (const source of words) {
        assert.ok(
          admitted.some(
            (entry) => source === entry || source.startsWith(`${entry}/`),
          ),
          `${location}: source is not admitted by the ignore file: ${source}`,
        );
        assert.ok(
          !posix.isAbsolute(source) &&
            posix.normalize(source) === source &&
            source !== ".." &&
            !source.startsWith("../"),
          `${location}: source is relative to the repository: ${source}`,
        );
        if (words.length > 1) {
          assert.ok(
            target.startsWith(`${workdir}/`) && target.endsWith("/"),
            `${location}: multiple sources require a directory under ${workdir}`,
          );
        }
        assert.equal(
          words.length === 1 ? target : posix.join(target, basename(source)),
          posix.join(workdir, source),
          `${location}: target preserves the relative place of ${source}`,
        );
        await cp(join(root, source), join(tree, source), {
          recursive: true,
          filter: (path) =>
            !relative(root, path)
              .split(sep)
              .some((name) =>
                excludedNames.some((pattern) => pattern.test(name)),
              ),
        });
      }
    }

    const dashboard = join(tree, "services/platform/hosted/dashboard/web");
    const manifest = JSON.parse(
      await readFile(join(dashboard, "package.json"), "utf8"),
    );
    assert.match(
      manifest.scripts["test:static"],
      /^node tests\/ui-contract\.mjs(?:\s*&&|\s*$)/,
      "test:static starts with node tests/ui-contract.mjs",
    );
    const result = spawnSync(process.execPath, ["tests/ui-contract.mjs"], {
      cwd: dashboard,
      encoding: "utf8",
    });
    const output = [result.stdout, result.stderr, result.error?.message]
      .filter(Boolean)
      .join("\n")
      .trim()
      .split(/\r?\n/)
      .slice(-25)
      .join("\n");
    assert.equal(
      result.status,
      0,
      `contract_check_passes_in_the_tree_of_the_image: contract check exits zero\n${output}`,
    );
  } finally {
    await rm(tree, { recursive: true, force: true });
  }
}

await contract_check_passes_in_the_tree_of_the_image();
console.log("contract_check_passes_in_the_tree_of_the_image passed");

async function image_and_dashboard_name_no_file_of_the_launchpad() {
  const root = fileURLToPath(new URL("../../../../../../", import.meta.url));
  const forbiddenPath = ["apps", "launchpad"].join("/");
  const imagePath = "docker/platform-dashboard-web/Dockerfile";
  const image = await readFile(join(root, imagePath), "utf8");
  const ignore = await readFile(
    join(root, `${imagePath}.dockerignore`),
    "utf8",
  );
  for (const line of image
    .split(/\r?\n/)
    .filter((line) => /^COPY\s/.test(line))) {
    assert.ok(
      !line.includes(forbiddenPath),
      `image copies explorer sources: ${line}`,
    );
  }
  for (const entry of ignore.split(/\r?\n/)) {
    assert.ok(
      !entry.includes(forbiddenPath),
      `image admits explorer sources: ${entry}`,
    );
  }
  const explorerFiles = [
    "apps/explorer/toolkit/theme/foundations/palette.ts",
    "apps/explorer/toolkit/theme/foundations/typography.ts",
    "apps/explorer/toolkit/theme/foundations/borders.ts",
    "apps/explorer/pages/_document.tsx",
  ];
  assert.deepEqual(
    image.split(/\r?\n/).filter((line) => /^COPY apps\/explorer\//.test(line)),
    explorerFiles.map((path) => `COPY ${path} /src/${path}`),
    "image copies precisely the explorer files read by the contract",
  );
  assert.deepEqual(
    ignore.split(/\r?\n/).filter((line) => line.startsWith("!apps/explorer")),
    explorerFiles.map((path) => `!${path}`),
    "image admits precisely the explorer files read by the contract",
  );
  async function checkDirectory(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (["node_modules", ".next"].includes(entry.name)) continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        await checkDirectory(path);
      } else {
        const contents = await readFile(path, "utf8");
        assert.ok(
          !contents.includes(forbiddenPath),
          `dashboard uses explorer sources: ${relative(root, path)}`,
        );
      }
    }
  }
  await checkDirectory(join(root, "services/platform/hosted/dashboard/web"));
}

await test(image_and_dashboard_name_no_file_of_the_launchpad);
