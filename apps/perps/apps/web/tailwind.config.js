const load = require("jiti")(__filename);
const base = load("../../packages/ui/tailwind.config.js");
const { lightThemePlugin } = load("../../packages/ui/src/tailwind");
const { WORKSPACE_THEME_CSS_VARS } = load("./src/theme/workspaceTheme");
const { WORKSPACE_LIGHT_THEME_CSS_VARS } = load("./src/theme/workspaceLightTheme");

module.exports = {
  ...base,
  content: ["./src/**/*.{js,ts,jsx,tsx}", "../../packages/*/src/**/*.{js,ts,jsx,tsx}"],
  plugins: [
    ...base.plugins,
    lightThemePlugin(),
    // Pages without the workspace provider and the initial paint use the same palette.
    ({ addBase }) => addBase({
      ":root": WORKSPACE_THEME_CSS_VARS,
      '[data-oui-theme="light"]': WORKSPACE_LIGHT_THEME_CSS_VARS,
    }),
  ],
};
