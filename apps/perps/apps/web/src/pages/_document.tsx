import { Head, Html, Main, NextScript } from "next/document";
import { WORKSPACE_THEME_CSS_VARS } from "../theme/workspaceTheme";
import { WORKSPACE_LIGHT_THEME_CSS_VARS } from "../theme/workspaceLightTheme";

function pageColor(theme: typeof WORKSPACE_THEME_CSS_VARS) {
  return "#" + theme["--oui-color-base-10"].split(" ")
    .map((value) => Number(value).toString(16).padStart(2, "0")).join("");
}

// The workspace stores its theme as a JSON string. Restore it before the body paints.
const restoreTheme = `
try {
  const theme = JSON.parse(localStorage.getItem("paxeerNetwork_theme_id"));
  document.documentElement.setAttribute("data-oui-theme", theme === "light" ? "light" : "dark");
} catch {}
const root = document.documentElement;
const bar = document.querySelector('meta[name="theme-color"]');
function syncColor() {
  bar.content = root.getAttribute("data-oui-theme") === "light"
    ? "${pageColor(WORKSPACE_LIGHT_THEME_CSS_VARS)}"
    : "${pageColor(WORKSPACE_THEME_CSS_VARS)}";
}
syncColor();
new MutationObserver(syncColor).observe(root, {attributeFilter:["data-oui-theme"]});
`;

export default function Document() {
  return (
    <Html>
      <Head>
        <meta name="theme-color" content={pageColor(WORKSPACE_THEME_CSS_VARS)} />
        <script dangerouslySetInnerHTML={{ __html: `(()=>{${restoreTheme}})()` }} />
      </Head>
      <body>
        <Main />
        <NextScript />
      </body>
    </Html>
  );
}
