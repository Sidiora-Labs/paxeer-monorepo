// The generated server binds its socket before running instrumentation.
// Run the same idempotent registration before loading that server.
const { renameSync, writeFileSync } = require("node:fs");
const dir = ".next-production/standalone/apps/web";
renameSync(dir + "/server.js", dir + "/next-server.js");
writeFileSync(
  dir + "/server.js",
  `process.chdir(__dirname)
process.env.NEXT_RUNTIME = "nodejs"
require("./.next-production/server/instrumentation.js").register().then(() => require("./next-server.js"))
`,
);
