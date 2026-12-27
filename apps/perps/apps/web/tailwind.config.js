const load = require("jiti")(__filename);
const base = load("../../packages/ui/tailwind.config.js");
const { lightThemePlugin } = load("../../packages/ui/src/tailwind");
module.exports = {
  ...base,
  plugins: [...base.plugins, lightThemePlugin()],
  content: [
    "./src/**/*.{js,ts,jsx,tsx}",
    "../../packages/*/src/**/*.{js,ts,jsx,tsx}",
  ],
};
