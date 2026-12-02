import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test, { after, before } from "node:test";
import { PNG } from "pngjs";
import { chromium } from "playwright";
import { checkSurface, FRAME_TAB_PRESSES, FRAME_TRAVERSAL_MS, keyboardFindings, planRenders, readSurface } from "../check.mjs";
import { DEVICES, GEOMETRY_WIDTHS, LIMITS, MODES, REPOSITORY, readSurface as readConfiguredSurface, renderMatrix } from "../config.mjs";
import { readGeometry } from "../geometry.mjs";
import { observePage } from "../browser.mjs";
import { serveFiles, startSurface } from "../server.mjs";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const cli = resolve(dirname(fileURLToPath(import.meta.url)), "../check.mjs");
const widths = [360, 390, 430, 768, 834, 1024, 1280, 1440, 1920, 2560, 844];
let root;
let files;
let server;
let address;
let external;
let externalAddress;
let externalRequests = 0;
let sequence = 0;
const lateRequests = { response: 0, answer: 0 };
const lateClosures = { response: 0, answer: 0 };
const lateResponseMs = LIMITS.navigationMs - 1000;
const surfaceSockets = new Set();
let socketConnections = 0;

before(async function serveTestPages() {
  root = await mkdtemp(join(tmpdir(), "ui-check-"));
  server = createServer((request, response) => {
    if (request.url === "/never") return;
    const url = new URL(request.url, "http://localhost");
    if (["/late.html", "/socket.html", "/base.css"].includes(url.pathname)) {
      readFile(join(fixtures, url.pathname.slice(1))).then((body) => {
        response.writeHead(200, { "content-type": url.pathname.endsWith(".css") ? "text/css" : "text/html" });
        response.end(body);
      }, () => response.destroy());
      return;
    }
    if (url.pathname === "/network-failure") { response.destroy(); return; }
    if (["/late-response", "/late-answer"].includes(url.pathname)) {
      const kind = url.pathname === "/late-response" ? "response" : "answer";
      lateRequests[kind]++;
      const timer = setTimeout(() => {
        if (kind === "answer") response.writeHead(302, { location: url.searchParams.get("address") });
        else response.writeHead(200, { "content-type": "text/plain" });
        response.end("Late response");
      }, lateResponseMs);
      response.on("close", () => {
        if (!response.writableEnded) lateClosures[kind]++;
        clearTimeout(timer);
      });
      return;
    }
    response.writeHead(200, { "content-type": "text/plain" });
    response.end("Ready");
  });
  server.on("upgrade", (request, socket) => {
    surfaceSockets.add(socket);
    socket.once("close", () => surfaceSockets.delete(socket));
    socket.on("error", () => socket.destroy());
    socket.on("data", () => socket.end(Buffer.from([0x88, 0])));
    const accept = createHash("sha1").update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const message = Buffer.from("Socket ready");
    socket.write(Buffer.concat([Buffer.from([0x81, message.length]), message]));
    socketConnections++;
  });
  await new Promise((resolve) => server.listen(0, "localhost", resolve));
  address = `http://localhost:${server.address().port}`;
  files = await serveFiles(fixtures, "http://localhost:0");
  external = createServer((request, response) => { externalRequests++; response.end("External service"); });
  external.on("upgrade", (request, socket) => { externalRequests++; socket.destroy(); });
  await new Promise((resolve) => external.listen(0, "localhost", resolve));
  externalAddress = `http://localhost:${external.address().port}`;
});

after(async function closeTestPages() {
  await files?.close();
  for (const socket of surfaceSockets) socket.destroy();
  for (const instance of [server, external]) {
    if (!instance) continue;
    await new Promise((resolve) => { instance.close(resolve); instance.closeAllConnections(); });
  }
  await rm(root, { recursive: true, force: true });
});

async function surfaceFor(name, options = {}) {
  const surface = {
    name: "Test surface", directory: fixtures,
    start: `${JSON.stringify(process.execPath)} -e "setInterval(()=>{},1000)"`,
    address: files.address, readyPath: "/clean.html",
    views: [{ name, path: `/${name}.html` }],
    answers: [], typeScale: [16, 24], ...options,
  };
  const filename = join(root, `surface-${++sequence}.json`);
  await writeFile(filename, JSON.stringify(surface));
  return filename;
}

async function execute(name, options = {}, renderOptions = {}) {
  const surface = await surfaceFor(name, options);
  const out = join(root, `renders-${sequence}`);
  const lines = [];
  const result = await checkSurface({ surface, out, ...renderOptions }, (line) => lines.push(line));
  assert.deepEqual(JSON.parse(await readFile(join(out, "result.json"), "utf8")), result);
  return { result, out, lines };
}

function assertMatrix(result) {
  assert.equal(result.renders.length, 34);
  assert.deepEqual([...new Set(result.renders.map((render) => render.size.width))], widths);
  assert.equal(result.renders.filter((render) => render.size.width === 844 && render.size.height === 390).length, 2);
  for (const render of result.renders) {
    assert.ok(render.rendered, JSON.stringify(render.findings));
    assert.equal(typeof render.hasContent, "boolean");
    for (const finding of render.findings) {
      for (const key of ["view", "state", "size", "scheme", "mode", "selector", "values"]) assert.ok(key in finding, key);
      assert.equal(finding.view, render.view);
      assert.equal(finding.state, render.state);
      assert.deepEqual(finding.size, render.size);
      assert.equal(finding.scheme, render.scheme);
      assert.equal(finding.mode, render.mode);
      assert.ok(finding.selector);
      assert.ok(Object.keys(finding.values).length);
    }
  }
}

async function cleanPagePassesWholeDeviceList() {
  const { result, out, lines } = await execute("clean");
  assertMatrix(result);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.ok(result.renders.every((render) => render.hasContent));
  assert.ok(result.renders.every((render) => render.cancelled === 0));
  assert.deepEqual(result.findings, []);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^clean: 34 renders, 0 did not render, 0 showed nothing, 0 findings, 0 retried$/);
  assert.match(lines[1], /^Total: 34 renders, 0 showed nothing, 0 findings, 0 cancelled, pass, 0 views and states with fewer than all modes, 0 retried$/);
  assert.equal((await readdir(out)).filter((file) => file.endsWith(".png")).length, 34);
  const png = await readFile(join(out, result.renders[0].screenshot));
  assert.equal(png.readUInt32BE(16), 360);
  assert.ok(png.readUInt32BE(20) > 900, "The screenshot includes content below the viewport");
  for (const render of result.renders.filter((entry) => entry.mode === "keyboard")) {
    assert.equal(render.focused.length, 2);
  }
}
test(cleanPagePassesWholeDeviceList);

async function generatedPartGivesTheTouchArea() {
  const { result, lines } = await execute("touch-area");
  assertMatrix(result);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.ok(result.renders.every((render) => render.hasContent));
  assert.ok(result.renders.every((render) => render.cancelled === 0));
  assert.deepEqual(result.findings, []);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^touch-area: 34 renders, 0 did not render, 0 showed nothing, 0 findings, 0 retried$/);
  assert.match(lines[1], /^Total: 34 renders, 0 showed nothing, 0 findings, 0 cancelled, pass, 0 views and states with fewer than all modes, 0 retried$/);
}
test(generatedPartGivesTheTouchArea);

async function scrollAreaAndLayerPageHasNoTouchFinding() {
  const { result, lines } = await execute("touch-area-layers");
  assertMatrix(result);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.ok(result.renders.every((render) => render.hasContent));
  assert.ok(result.renders.every((render) => render.cancelled === 0));
  assert.deepEqual(result.findings, []);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^touch-area-layers: 34 renders, 0 did not render, 0 showed nothing, 0 findings, 0 retried$/);
  assert.match(lines[1], /^Total: 34 renders, 0 showed nothing, 0 findings, 0 cancelled, pass, 0 views and states with fewer than all modes, 0 retried$/);
}
test(scrollAreaAndLayerPageHasNoTouchFinding);

let shortLayerRun;
function shortLayerResult() {
  shortLayerRun ??= execute("touch-area-layers-short");
  return shortLayerRun;
}

function assertShortLayerControls(result, ids) {
  const renders = result.renders.filter((render) => render.size.width <= 834);
  assert.equal(renders.length, 16);
  for (const render of renders) {
    for (const id of ids) {
      const findings = render.findings.filter((finding) => finding.selector === `#${id}`);
      assert.equal(findings.length, 1, `${id}: ${JSON.stringify(render)}`);
      assert.equal(findings[0].kind, "touch");
    }
  }
}

async function shortLayerPageFindsOnlyItsControls() {
  const { result } = await shortLayerResult();
  const ids = ["start", "top", "hidden", "reversed", "self", "fixed-a", "fixed-b", "sticky-a", "sticky-b"];
  assertMatrix(result);
  assert.equal(result.passed, false);
  assertShortLayerControls(result, ids);
  assert.equal(result.findings.length, 16 * ids.length);
  assert.ok(result.findings.every((finding) => finding.kind === "touch" && finding.size.width <= 834));
  for (const render of result.renders) {
    assert.deepEqual(render.findings.map((finding) => finding.selector).sort(), render.size.width <= 834 ? ids.map((id) => `#${id}`).sort() : []);
    for (const finding of render.findings) {
      assert.deepEqual(Object.keys(finding.values).sort(), ["areaHeight", "areaWidth", "height", "minimum", "width"]);
      for (const value of Object.values(finding.values)) assert.ok(Number.isFinite(value));
      assert.equal(finding.values.minimum, 44);
      assert.equal(finding.values.width, 32);
      assert.equal(finding.values.height, 32);
      assert.ok(finding.values.areaWidth < 44 || finding.values.areaHeight < 44);
    }
  }
}
test(shortLayerPageFindsOnlyItsControls);

async function partBeforeTheStartOfAScrollAreaDoesNotCount() {
  const { result } = await shortLayerResult();
  assertShortLayerControls(result, ["start", "top"]);
}
test(partBeforeTheStartOfAScrollAreaDoesNotCount);

async function hiddenOverflowCutsAPartToTheBoxAsBefore() {
  const { result } = await shortLayerResult();
  assertShortLayerControls(result, ["hidden"]);
}
test(hiddenOverflowCutsAPartToTheBoxAsBefore);

async function reversedScrollBoxCutsAPartToTheBoxAsBefore() {
  const { result } = await shortLayerResult();
  assertShortLayerControls(result, ["reversed"]);
}
test(reversedScrollBoxCutsAPartToTheBoxAsBefore);

async function controlThatScrollsCutsItsOwnPart() {
  const { result } = await shortLayerResult();
  assertShortLayerControls(result, ["self"]);
}
test(controlThatScrollsCutsItsOwnPart);

async function partOverAControlOfTheSameFixedBoxDoesNotCount() {
  const { result } = await shortLayerResult();
  assertShortLayerControls(result, ["fixed-a", "fixed-b"]);
}
test(partOverAControlOfTheSameFixedBoxDoesNotCount);

async function partOverAControlOfTheSameStickyBoxDoesNotCount() {
  const { result } = await shortLayerResult();
  assertShortLayerControls(result, ["sticky-a", "sticky-b"]);
}
test(partOverAControlOfTheSameStickyBoxDoesNotCount);

let shortTouchAreaRun;
function shortTouchAreaResult() {
  shortTouchAreaRun ??= execute("touch-area-short");
  return shortTouchAreaRun;
}

function assertShortTouchControls(result, ids) {
  const renders = result.renders.filter((render) => render.size.width <= 834);
  assert.equal(renders.length, 16);
  for (const render of renders) {
    for (const id of ids) {
      const findings = render.findings.filter((finding) => finding.selector === `#${id}`);
      assert.equal(findings.length, 1, `${id}: ${JSON.stringify(render)}`);
      assert.equal(findings[0].kind, "touch");
    }
  }
  for (const render of result.renders) {
    assert.ok(render.findings.every((finding) => !["#large", "#disabled", "#inline"].includes(finding.selector)), JSON.stringify(render.findings));
  }
}

async function shortTouchAreaPageFindsOnlyItsControls() {
  const { result } = await shortTouchAreaResult();
  const ids = ["bare", "small", "clipped", "rowclip", "unplaced", "passive", "near-a", "near-b", "halves", "scaled", "turned"];
  assertMatrix(result);
  assert.equal(result.passed, false);
  assertShortTouchControls(result, ids);
  assert.equal(result.findings.length, 16 * ids.length);
  assert.ok(result.findings.every((finding) => finding.kind === "touch" && finding.size.width <= 834));
  for (const render of result.renders) {
    assert.deepEqual(render.findings.map((finding) => finding.selector).sort(), render.size.width <= 834 ? ids.map((id) => `#${id}`).sort() : []);
    for (const finding of render.findings) {
      assert.deepEqual(Object.keys(finding.values).sort(), ["areaHeight", "areaWidth", "height", "minimum", "width"]);
      for (const value of Object.values(finding.values)) assert.ok(Number.isFinite(value));
      assert.equal(finding.values.minimum, 44);
      if (finding.selector === "#bare") {
        assert.equal(finding.values.areaWidth, finding.values.width);
        assert.equal(finding.values.areaHeight, finding.values.height);
      }
      if (finding.selector === "#small") {
        assert.ok(Math.abs(finding.values.areaWidth - 40) <= 0.5);
        assert.ok(Math.abs(finding.values.areaHeight - 40) <= 0.5);
      }
    }
  }
}
test(shortTouchAreaPageFindsOnlyItsControls);

async function controlWithoutAPartKeepsItsTouchFinding() {
  const { result } = await shortTouchAreaResult();
  assertShortTouchControls(result, ["bare"]);
}
test(controlWithoutAPartKeepsItsTouchFinding);

async function partBelowTheLimitKeepsTheTouchFinding() {
  const { result } = await shortTouchAreaResult();
  assertShortTouchControls(result, ["small"]);
}
test(partBelowTheLimitKeepsTheTouchFinding);

async function partCutByItsOwnControlDoesNotCount() {
  const { result } = await shortTouchAreaResult();
  assertShortTouchControls(result, ["clipped"]);
}
test(partCutByItsOwnControlDoesNotCount);

async function partCutByAnAncestorDoesNotCount() {
  const { result } = await shortTouchAreaResult();
  assertShortTouchControls(result, ["rowclip"]);
}
test(partCutByAnAncestorDoesNotCount);

async function partOfAnUnplacedControlDoesNotCount() {
  const { result } = await shortTouchAreaResult();
  assertShortTouchControls(result, ["unplaced"]);
}
test(partOfAnUnplacedControlDoesNotCount);

async function partWithoutPointerEventsDoesNotCount() {
  const { result } = await shortTouchAreaResult();
  assertShortTouchControls(result, ["passive"]);
}
test(partWithoutPointerEventsDoesNotCount);

async function partOverAnotherControlDoesNotCount() {
  const { result } = await shortTouchAreaResult();
  assertShortTouchControls(result, ["near-a", "near-b"]);
}
test(partOverAnotherControlDoesNotCount);

async function twoPartsDoNotAddUpToOneTouchArea() {
  const { result } = await shortTouchAreaResult();
  assertShortTouchControls(result, ["halves"]);
}
test(twoPartsDoNotAddUpToOneTouchArea);

async function scaledControlCountsWithItsDrawnBoxAlone() {
  const { result } = await shortTouchAreaResult();
  assertShortTouchControls(result, ["scaled"]);
  for (const finding of result.findings.filter((finding) => finding.selector === "#scaled")) {
    assert.equal(finding.values.width, 24);
    assert.equal(finding.values.height, 24);
    assert.equal(finding.values.areaWidth, finding.values.width);
    assert.equal(finding.values.areaHeight, finding.values.height);
  }
}
test(scaledControlCountsWithItsDrawnBoxAlone);

async function fullPageCaptureKeepsTheDeviceMatrixAndContentMeasurements() {
  const { result, out } = await execute("capture", { views: [{ name: "capture", path: "/capture.html?screens=2", modes: ["default"] }] });
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.equal(result.renders.length, 22);
  assert.deepEqual(result.findings, []);
  assert.equal(result.retriedCount, 0);
  for (const render of result.renders) {
    assert.equal(render.rendered, true);
    assert.equal(render.hasContent, true);
    assert.equal(render.cancelled, 0);
    const image = PNG.sync.read(await readFile(join(out, render.screenshot)));
    assert.equal(image.width, render.size.width);
    assert.equal(image.height, render.size.height * 2);
  }
}
test(fullPageCaptureKeepsTheDeviceMatrixAndContentMeasurements);

async function emptyBodyReportsLoadAtEverySize() {
  const { result, lines } = await execute("blank");
  assertMatrix(result);
  assert.equal(result.passed, false);
  for (const render of result.renders) {
    assert.equal(render.hasContent, false);
    assert.deepEqual(render.findings.map((finding) => finding.kind), ["load", "load"]);
    assert.deepEqual(render.findings.map((finding) => finding.values.source), ["empty-document", "single-colour-viewport"]);
  }
  assert.deepEqual(lines, [
    "blank: 34 renders, 0 did not render, 34 showed nothing, 68 findings, 0 retried",
    "Total: 34 renders, 34 showed nothing, 68 findings, 0 cancelled, fail, 0 views and states with fewer than all modes, 0 retried",
  ]);
}
test(emptyBodyReportsLoadAtEverySize);

async function onlyClippedTextReportsLoad() {
  const { result } = await execute("blank", { views: [{ name: "clipped", path: "/blank.html?clipped" }] });
  assertMatrix(result);
  assert.equal(result.passed, false);
  for (const render of result.renders) {
    assert.equal(render.hasContent, false);
    assert.deepEqual(render.findings.map((finding) => finding.kind), ["load", "load"]);
    assert.deepEqual(render.findings.map((finding) => finding.values.source), ["empty-document", "single-colour-viewport"]);
  }
}
test(onlyClippedTextReportsLoad);

async function coveredTextReportsTheViewportMeasurement() {
  const { result, lines, out } = await execute("covered", { views: [{
    name: "covered", path: "/covered.html", states: [{ name: "revealed", steps: [
      { action: "press", selector: "body", key: "Escape" },
    ] }],
  }] });
  assert.equal(result.renders.length, 68);
  assert.equal(result.passed, false);
  assert.equal(result.findings.length, 34);
  for (const state of ["default", "revealed"]) {
    const renders = result.renders.filter((render) => render.state === state);
    assertMatrix({ renders });
    for (const render of renders) {
      assert.equal(render.hasContent, state === "revealed");
      if (state === "default") {
        assert.equal(render.findings.length, 1);
        assert.equal(render.findings[0].kind, "load");
        assert.equal(render.findings[0].values.source, "single-colour-viewport");
      } else assert.deepEqual(render.findings, []);
    }
  }
  const png = await readFile(join(out, result.renders[0].screenshot));
  assert.ok(png.readUInt32BE(20) > 900, "Viewport content is measured separately from the full-page screenshot");
  assert.deepEqual(lines, [
    "covered: 68 renders, 0 did not render, 34 showed nothing, 34 findings, 0 retried",
    "Total: 68 renders, 34 showed nothing, 34 findings, 0 cancelled, fail, 0 views and states with fewer than all modes, 0 retried",
  ]);
}
test(coveredTextReportsTheViewportMeasurement);

async function oneLineOfTextShowsContent() {
  const { result } = await execute("blank", { views: [{ name: "text", path: "/blank.html?text" }] });
  assertMatrix(result);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.ok(result.renders.every((render) => render.hasContent));
}
test(oneLineOfTextShowsContent);

async function imageWithAreaShowsContent() {
  const { result } = await execute("blank", { views: [{ name: "image", path: "/blank.html?image" }] });
  assertMatrix(result);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.ok(result.renders.every((render) => render.hasContent));
}
test(imageWithAreaShowsContent);

async function contentMeasurementCannotBeOmitted() {
  for (const change of [
    { checkContent: false },
    { views: [{ name: "blank", path: "/blank.html", checkContent: false }] },
    { views: [{ name: "blank", path: "/blank.html", states: [{ name: "ready", checkContent: false, steps: [{ action: "press", selector: "body", key: "Escape" }] }] }] },
    { views: [{ name: "blank", path: "/blank.html", states: [{ name: "ready", steps: [{ action: "press", selector: "body", key: "Escape", checkContent: false }] }] }] },
  ]) {
    const surface = await surfaceFor("blank", change);
    await assert.rejects(readSurface(surface), /unknown field checkContent/);
  }
}
test(contentMeasurementCannotBeOmitted);

async function parallelRendersPreserveContentFindingsAndCounts() {
  const surface = await surfaceFor("content", { views: [
    { name: "blank", path: "/blank.html" },
    { name: "covered", path: "/covered.html", states: [{ name: "revealed", steps: [
      { action: "press", selector: "body", key: "Escape" },
    ] }] },
    { name: "text", path: "/blank.html?text" },
  ] });
  const results = [];
  for (const jobs of [1, 4]) {
    const out = join(root, `content-${sequence}-${jobs}`);
    const lines = [];
    const result = await checkSurface({ surface, out, jobs }, (line) => lines.push(line));
    assert.deepEqual(JSON.parse(await readFile(join(out, "result.json"), "utf8")), result);
    assert.equal(result.passed, false);
    assert.equal(result.renders.length, 136);
    assert.ok(result.renders.every((render) => render.rendered));
    assert.equal(result.renders.filter((render) => !render.hasContent).length, 68);
    assert.equal(result.findings.length, 102);
    assert.deepEqual([...new Set(result.findings.map((finding) => finding.values.source))], ["empty-document", "single-colour-viewport"]);
    assert.deepEqual(lines, [
      "blank: 34 renders, 0 did not render, 34 showed nothing, 68 findings, 0 retried",
      "covered: 68 renders, 0 did not render, 34 showed nothing, 34 findings, 0 retried",
      "text: 34 renders, 0 did not render, 0 showed nothing, 0 findings, 0 retried",
      "Total: 136 renders, 68 showed nothing, 102 findings, 0 cancelled, fail, 0 views and states with fewer than all modes, 0 retried",
    ]);
    results.push({ result, lines });
  }
  assert.deepEqual(results[1], results[0]);
}
test(parallelRendersPreserveContentFindingsAndCounts);

async function eachPageReportsOnlyItsFindingKind() {
  for (const kind of ["load", "sideways", "cut", "contrast", "touch", "focus", "shift", "motion", "scale"]) {
    const { result } = await execute(kind);
    assertMatrix(result);
    assert.equal(result.passed, false, kind);
    assert.deepEqual([...new Set(result.findings.map((finding) => finding.kind))], [kind], JSON.stringify(result.findings));
    assert.ok(result.findings.length > 0, kind);
    if (kind === "focus") {
      assert.ok(result.findings.every((finding) => finding.mode === "keyboard"));
      assert.equal(result.renders.filter((render) => render.findings.length).length, 4);
    } else if (kind === "motion") {
      assert.ok(result.findings.every((finding) => finding.mode === "reduced-motion"));
      assert.equal(result.renders.filter((render) => render.findings.length).length, 4);
    } else if (kind === "touch") {
      assert.ok(result.findings.every((finding) => finding.size.width <= 834));
    } else {
      assert.ok(result.renders.every((render) => render.findings.length), kind);
    }
    if (kind === "load") {
      const sources = new Set(result.findings.map((finding) => finding.values.source));
      for (const source of ["console", "pageerror", "unhandledrejection", "response", "unanswered-request"]) assert.ok(sources.has(source), source);
      for (const resource of ["stylesheet", "script"]) assert.ok(result.findings.some((finding) => finding.values.resource === resource));
    }
  }
}
test(eachPageReportsOnlyItsFindingKind);

async function controlsUseThreeToOneContrast() {
  const { result } = await execute("control-contrast");
  assertMatrix(result);
  assert.equal(result.passed, false);
  assert.deepEqual([...new Set(result.findings.map((finding) => finding.kind))], ["contrast"]);
  assert.ok(result.findings.every((finding) => finding.values.rule === "ui-control-contrast"));
  const surface = await surfaceFor("control-contrast");
  const command = await runCli(["--surface", surface, "--out", join(root, "control-status")]);
  assert.notEqual(command.code, 0);
  assert.match(command.stdout, /findings, 0 cancelled, fail/);
}
test(controlsUseThreeToOneContrast);

async function labelledControlsPassWithAQuietEdge() {
  const { result, lines } = await execute("control-contrast-labelled");
  assertMatrix(result);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.ok(result.renders.every((render) => render.hasContent));
  assert.ok(result.renders.every((render) => render.cancelled === 0));
  assert.deepEqual(result.findings, []);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^control-contrast-labelled: 34 renders, 0 did not render, 0 showed nothing, 0 findings, 0 retried$/);
  assert.match(lines[1], /^Total: 34 renders, 0 showed nothing, 0 findings, 0 cancelled, pass, 0 views and states with fewer than all modes, 0 retried$/);
}
test(labelledControlsPassWithAQuietEdge);

let bareControlContrastRun;
function bareControlContrastResult() {
  bareControlContrastRun ??= execute("control-contrast-bare");
  return bareControlContrastRun;
}

function bareControlContrastParts(result, id) {
  assertMatrix(result);
  return result.renders.map((render) => {
    const findings = render.findings.filter((finding) => finding.selector === `#${id}`);
    assert.equal(findings.length, 1, `${id}: ${JSON.stringify(render)}`);
    const finding = findings[0];
    assert.equal(finding.kind, "contrast");
    assert.equal(finding.values.rule, "ui-control-contrast");
    const measurement = finding.values.measurements[0];
    assert.equal(measurement.minimum, 3);
    assert.equal(measurement.minimum, LIMITS.controlContrast);
    return measurement;
  });
}

function assertBareControlBorder(result, id) {
  for (const { minimum, parts } of bareControlContrastParts(result, id)) {
    assert.deepEqual(parts.map((part) => part.part), ["borderTop", "borderRight", "borderBottom", "borderLeft"]);
    for (const part of parts) {
      assert.ok(Number.isFinite(part.ratio), JSON.stringify(part));
      assert.ok(part.ratio < minimum, JSON.stringify(part));
    }
  }
}

async function bareControlPageFindsOnlyItsControls() {
  const { result } = await bareControlContrastResult();
  const selectors = ["#empty", "#hidden", "#icon", "#fill", "#tick"].sort();
  assertMatrix(result);
  assert.equal(result.passed, false);
  assert.equal(result.findings.length, 34 * selectors.length);
  assert.ok(result.findings.every((finding) => finding.kind === "contrast" && finding.values.rule === "ui-control-contrast"));
  for (const render of result.renders) {
    assert.equal(render.hasContent, true);
    assert.deepEqual(render.findings.map((finding) => finding.selector).sort(), selectors);
  }
}
test(bareControlPageFindsOnlyItsControls);

async function emptyFieldKeepsItsEdgeFinding() {
  const { result } = await bareControlContrastResult();
  assertBareControlBorder(result, "empty");
}
test(emptyFieldKeepsItsEdgeFinding);

async function clippedTextDoesNotIdentifyAControl() {
  const { result } = await bareControlContrastResult();
  assertBareControlBorder(result, "hidden");
}
test(clippedTextDoesNotIdentifyAControl);

async function iconControlKeepsItsIconFinding() {
  const { result } = await bareControlContrastResult();
  for (const { minimum, parts } of bareControlContrastParts(result, "icon")) {
    assert.ok(parts.every((part) => !part.part.startsWith("border") && part.part !== "background"), JSON.stringify(parts));
    assert.ok(parts.some((part) => part.part === "stroke" && Number.isFinite(part.ratio) && part.ratio < minimum), JSON.stringify(parts));
  }
}
test(iconControlKeepsItsIconFinding);

async function bareFillKeepsItsFinding() {
  const { result } = await bareControlContrastResult();
  for (const { minimum, parts } of bareControlContrastParts(result, "fill")) {
    assert.deepEqual(parts.map((part) => part.part), ["background"]);
    assert.ok(Number.isFinite(parts[0].ratio), JSON.stringify(parts));
    assert.ok(parts[0].ratio < minimum, JSON.stringify(parts));
  }
}
test(bareFillKeepsItsFinding);

async function checkboxValueDoesNotIdentifyIt() {
  const { result } = await bareControlContrastResult();
  assertBareControlBorder(result, "tick");
}
test(checkboxValueDoesNotIdentifyIt);

async function fluidTypeStepsPass() {
  const { result } = await execute("fluid", { typeScale: [{ min: 16, max: 24 }] });
  assertMatrix(result);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
}
test(fluidTypeStepsPass);

async function runCli(args) {
  const child = spawn(process.execPath, [cli, ...args], { stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  const code = await new Promise((resolve, reject) => { child.once("error", reject); child.once("close", resolve); });
  return { code, stdout, stderr };
}

async function commandListsDeviceSizes() {
  const result = await runCli(["--list"]);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split("\n"), DEVICES.map(({ width, height }) => `${width} x ${height}`));
  assert.equal(renderMatrix().length, 34);
}
test(commandListsDeviceSizes);

async function repositoryOutputIsRefused() {
  const surface = await surfaceFor("clean");
  for (const out of [REPOSITORY, join(REPOSITORY, "tools/ui-check/screenshots")]) {
    const result = await runCli(["--surface", surface, "--out", out]);
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /outside the repository/);
  }
  const link = join(root, "repository");
  await symlink(REPOSITORY, link);
  await assert.rejects(checkSurface({ surface, out: join(link, "screenshots") }), /outside the repository/);
}
test(repositoryOutputIsRefused);

async function limitsAndExemptionsAreRefused() {
  for (const change of [
    { limits: { touch: 1 } },
    { exemptions: ["touch"] },
    { views: [{ name: "clean", path: "/clean.html", exemptions: ["contrast"] }] },
    { views: [{ name: "clean", path: "/clean.html", states: [{ name: "shown", steps: [{ action: "click", selector: "button", exempt: "touch" }] }] }] },
    { typeScale: [{ min: 16, max: 24, tolerance: 100 }] },
  ]) {
    const surface = await surfaceFor("clean", change);
    const result = await runCli(["--surface", surface, "--out", join(root, `refused-${sequence}`)]);
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /unknown field/);
  }
}
test(limitsAndExemptionsAreRefused);

async function missingViewReturnsNonzero() {
  const surface = await surfaceFor("missing");
  const out = join(root, "missing");
  const result = await runCli(["--surface", surface, "--out", out]);
  assert.notEqual(result.code, 0);
  const report = JSON.parse(await readFile(join(out, "result.json"), "utf8"));
  assert.equal(report.passed, false);
  assert.equal(report.renders.length, 34);
  assert.ok(report.renders.every((render) => !render.rendered));
  assert.ok(report.findings.some((finding) => /View did not answer/.test(finding.values.message)));
}
test(missingViewReturnsNonzero);

async function unavailableSurfaceReturnsNonzero() {
  const surface = await surfaceFor("clean", { start: `${JSON.stringify(process.execPath)} -e "process.exit(2)"`, address, readyPath: "/never" });
  const out = join(root, "unavailable");
  const result = await runCli(["--surface", surface, "--out", out]);
  assert.notEqual(result.code, 0);
  const report = JSON.parse(await readFile(join(out, "result.json"), "utf8"));
  assert.equal(report.passed, false);
  assert.equal(report.renders.length, 0);
  assert.equal(report.findings[0].kind, "load");
  assert.match(report.findings[0].values.message, /before readiness/);
}
test(unavailableSurfaceReturnsNonzero);

async function delayedContentSurface() {
  const directory = await mkdtemp(join(root, "ready-steps-"));
  await writeFile(join(directory, "index.html"), `<!doctype html><html lang="en">
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Content readiness</title><link rel="icon" href="data:,">
    <style>
      html { font: 16px/1.5 sans-serif; background: white; color: black; }
      body { margin: 16px; } p { font-size: 16px; }
      button { font: inherit; min-width: 64px; min-height: 48px; color: black; background: white; }
      :focus-visible { outline: 3px solid blue; outline-offset: 2px; }
    </style>
    <body><p>Content arrives after loading.</p><div id="content"></div>
    <button id="show" onclick="document.querySelector('#status').textContent = document.querySelector('#late') ? 'State follows content' : 'Content is pending'">Show state</button>
    <p id="status"></p>
    <script>
      addEventListener('load', () => setTimeout(() => {
        const text = document.createElement('p');
        text.id = 'late'; text.textContent = 'Content is ready';
        document.querySelector('#content').append(text);
      }, 250));
    </script></body></html>`);
  const serving = await serveFiles(directory, "http://localhost:0");
  return { directory, address: serving.address, readyPath: "/index.html", close: serving.close };
}

async function readyStepsWaitBeforeTextEnlargement() {
  const serving = await delayedContentSurface();
  try {
    for (const ready of [undefined, [{ action: "wait", text: "Content is ready" }]]) {
      const { result } = await execute("ready", {
        directory: serving.directory, address: serving.address, readyPath: serving.readyPath,
        views: [{ name: "ready", path: "/index.html", modes: ["default", "double-text"], ...(ready ? { ready } : {}) }],
      });
      assert.ok(result.renders.every((render) => render.rendered && render.hasContent), JSON.stringify(result.findings));
      const enlarged = result.renders.filter((render) => render.mode === "double-text");
      assert.equal(enlarged.length, 4);
      if (ready) {
        assert.equal(result.passed, true, JSON.stringify(result.findings));
        assert.deepEqual(result.findings, []);
      } else {
        assert.equal(result.passed, false);
        for (const render of enlarged) {
          assert.ok(render.findings.some((finding) => finding.kind === "scale" && finding.selector === "#late"), JSON.stringify(render.findings));
        }
      }
    }
  } finally { await serving.close(); }
}
test(readyStepsWaitBeforeTextEnlargement);

async function readyStepsPrecedeNamedStateSteps() {
  const serving = await delayedContentSurface();
  try {
    const { result } = await execute("ready", {
      directory: serving.directory, address: serving.address, readyPath: serving.readyPath,
      views: [{ name: "ready", path: "/index.html", ready: [{ action: "wait", text: "Content is ready" }], states: [{
        name: "shown", steps: [{ action: "click", selector: "#show" }, { action: "wait", text: "State follows content" }],
      }] }],
    });
    assert.equal(result.passed, true, JSON.stringify(result.findings));
    assert.deepEqual(result.findings, []);
    for (const state of ["default", "shown"]) assertMatrix({ renders: result.renders.filter((render) => render.state === state) });
  } finally { await serving.close(); }
}
test(readyStepsPrecedeNamedStateSteps);

async function readyStepsUseStateStepValidation() {
  for (const ready of [null, {}, [{ action: "pause" }], [{ action: "wait", text: "" }], [{ action: "wait", text: "Content", timeout: 1 }]]) {
    const surface = await surfaceFor("clean", { views: [{ name: "clean", path: "/clean.html", ready }] });
    await assert.rejects(readSurface(surface), /must be an array|State action|nonempty string|unknown field/);
  }
  const unknown = await surfaceFor("clean", { views: [{ name: "clean", path: "/clean.html", ready: [], other: [] }] });
  await assert.rejects(readSurface(unknown), /view: unknown field other/);
  const empty = await surfaceFor("clean", { views: [{ name: "clean", path: "/clean.html", ready: [] }] });
  assert.deepEqual((await readSurface(empty)).views[0].ready, []);
}
test(readyStepsUseStateStepValidation);

async function stateStepsAndViewSelectionRender() {
  const surface = await surfaceFor("states", { views: [
    { name: "states", path: "/states.html", states: [{ name: "filled", steps: [
      { action: "fill", selector: "#entry", value: "Ready" },
      { action: "press", selector: "#entry", key: "Tab" },
      { action: "click", selector: "#show" },
      { action: "wait", text: "Ready" },
    ] }] },
    { name: "other", path: "/missing.html" },
  ] });
  const out = join(root, "states");
  const result = await runCli(["--surface", surface, "--out", out, "--view", "states"]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  const report = JSON.parse(await readFile(join(out, "result.json"), "utf8"));
  assert.equal(report.passed, true, JSON.stringify(report.findings));
  assert.equal(report.renders.length, 68);
  assert.deepEqual([...new Set(report.renders.map((render) => render.state))], ["default", "filled"]);
  assert.ok(report.renders.every((render) => render.view === "states"));
}
test(stateStepsAndViewSelectionRender);

async function fixedAnswersStayInTheBrowser() {
  const answer = join(root, "answer.json");
  await writeFile(answer, JSON.stringify({ message: "Fixed answer" }));
  const surface = await surfaceFor("answers", {
    views: [{ name: "answers", path: `/answers.html?address=${encodeURIComponent(`${externalAddress}/data`)}`, states: [{ name: "answered", steps: [{ action: "wait", text: "Fixed answer" }] }] }],
    answers: [{ method: "GET", pattern: `${externalAddress}/*`, file: "answer.json", headers: { "content-type": "application/json", "access-control-allow-origin": "*" } }],
  });
  const result = await checkSurface({ surface, out: join(root, "answers") }, () => {});
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.equal(result.renders.length, 68);
  assert.equal(externalRequests, 0);
  const blockedSurface = await surfaceFor("answers", {
    views: [{ name: "answers", path: `/answers.html?address=${encodeURIComponent(`${externalAddress}/unanswered`)}` }],
  });
  const blocked = await checkSurface({ surface: blockedSurface, out: join(root, "blocked") }, () => {});
  assert.equal(blocked.passed, false);
  assert.deepEqual([...new Set(blocked.findings.map((finding) => finding.kind))], ["load"]);
  assert.ok(blocked.findings.some((finding) => finding.values.source === "unanswered-request"));
  assert.equal(externalRequests, 0);
}
test(fixedAnswersStayInTheBrowser);

async function fixedAnswersUseStateViewAndSurfaceOrder() {
  const pattern = `${externalAddress}/ordered`;
  const filesByLevel = {
    surface: join(root, "surface-answer.json"),
    view: join(root, "view-answer.json"),
    state: join(root, "state-answer.json"),
  };
  for (const [level, filename] of Object.entries(filesByLevel)) {
    await writeFile(filename, JSON.stringify({ message: `${level} answer` }));
  }
  const answer = (file) => ({ method: "GET", pattern, file: file.slice(root.length + 1), headers: { "content-type": "application/json" } });
  const page = `/answers.html?address=${encodeURIComponent(pattern)}`;
  const surface = await surfaceFor("ordered", {
    answers: [answer(filesByLevel.surface)],
    views: [
      { name: "surface", path: page, modes: ["default"], states: [{ name: "surface", modes: ["default"], steps: [{ action: "wait", text: "surface answer" }] }] },
      { name: "view", path: page, modes: ["default"], answers: [answer(filesByLevel.view)], states: [{ name: "view", modes: ["default"], steps: [{ action: "wait", text: "view answer" }] }] },
      { name: "state", path: page, modes: ["default"], states: [{ name: "state", modes: ["default"], steps: [{ action: "wait", text: "state answer" }], answers: [answer(filesByLevel.state)] }] },
    ],
  });
  const result = await checkSurface({ surface, out: join(root, "ordered") }, () => {});
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.equal(result.renders.length, 132);
  assert.deepEqual(result.views, [
    { name: "surface", modes: ["default"], answers: 0, states: [{ name: "surface", modes: ["default"], answers: 0 }] },
    { name: "view", modes: ["default"], answers: 1, states: [{ name: "view", modes: ["default"], answers: 0 }] },
    { name: "state", modes: ["default"], answers: 0, states: [{ name: "state", modes: ["default"], answers: 1 }] },
  ]);
  assert.equal(externalRequests, 0);
}
test(fixedAnswersUseStateViewAndSurfaceOrder);

async function fixedAnswersStayWithinTheirStateAndView() {
  const pattern = `${externalAddress}/isolated`;
  const stateFile = join(root, "isolated-state-answer.json");
  const viewFile = join(root, "isolated-view-answer.json");
  await writeFile(stateFile, JSON.stringify({ message: "state only" }));
  await writeFile(viewFile, JSON.stringify({ message: "view only" }));
  const entry = (file) => ({ method: "GET", pattern, file: file.slice(root.length + 1), headers: { "content-type": "application/json" } });
  const path = `/answers.html?address=${encodeURIComponent(pattern)}`;
  const surface = await surfaceFor("isolated", {
    views: [
      { name: "states", path, modes: ["default"], states: [
        { name: "first", modes: ["default"], steps: [{ action: "wait", text: "state only" }], answers: [entry(stateFile)] },
        { name: "second", modes: ["default"], steps: [{ action: "wait", text: "state only" }] },
      ] },
      { name: "scoped", path, modes: ["default"], answers: [entry(viewFile)] },
      { name: "other", path, modes: ["default"], answers: [] },
    ],
  });
  const result = await checkSurface({ surface, out: join(root, "isolated") }, () => {});
  assert.equal(result.renders.filter((render) => render.view === "states" && render.state === "first").every((render) => render.findings.length === 0), true);
  assert.ok(result.renders.filter((render) => render.view === "states" && render.state === "second").every((render) => render.findings.some((finding) => finding.values.source === "unanswered-request")));
  assert.ok(result.renders.filter((render) => render.view === "scoped").every((render) => render.findings.length === 0));
  assert.ok(result.renders.filter((render) => render.view === "other").every((render) => render.findings.some((finding) => finding.values.source === "unanswered-request")));
  assert.equal(result.passed, false);
  assert.equal(externalRequests, 0);
}
test(fixedAnswersStayWithinTheirStateAndView);

async function lateRequestsKeepReportsAndExitStatus() {
  assert.ok(lateResponseMs > LIMITS.settleMs);
  await writeFile(join(root, "late-answer.txt"), "Fixed answer");
  const answered = `${externalAddress}/late-answer`;
  const path = `/late.html?answer=${encodeURIComponent(answered)}`;
  const outsideRequests = externalRequests;
  for (const withFinding of [false, true]) {
    const surface = await surfaceFor("late", {
      address, readyPath: "/late.html",
      views: [
        { name: "late", path, modes: ["default"] },
        { name: "following", path: `${path}${withFinding ? "&finding" : ""}`, modes: ["default"] },
      ],
      answers: [{ method: "GET", pattern: answered, file: "late-answer.txt" }],
    });
    const outcomes = [];
    for (const jobs of [1, 4]) {
      const started = { ...lateRequests };
      const closed = { ...lateClosures };
      const out = join(root, `late-${withFinding}-${jobs}`);
      const command = await runCli(["--surface", surface, "--out", out, "--jobs", String(jobs)]);
      assert.equal(command.stderr, "");
      assert.equal(command.code, withFinding ? 1 : 0, command.stdout);
      const report = JSON.parse(await readFile(join(out, "result.json"), "utf8"));
      assert.equal(report.passed, !withFinding);
      assert.equal(report.renders.length, 44);
      assert.ok(report.renders.every((render) => render.rendered && render.hasContent));
      assert.equal(report.findings.length, withFinding ? 22 : 0);
      for (const finding of report.findings) {
        assert.equal(finding.view, "following");
        assert.equal(finding.kind, "load");
        assert.equal(finding.values.source, "console");
        assert.equal(finding.values.message, "Page finding");
      }
      assert.deepEqual(command.stdout.trim().split("\n"), [
        "late: 22 renders, 0 did not render, 0 showed nothing, 0 findings, 0 retried",
        `following: 22 renders, 0 did not render, 0 showed nothing, ${withFinding ? 22 : 0} findings, 0 retried`,
        `Total: 44 renders, 0 showed nothing, ${withFinding ? 22 : 0} findings, 0 cancelled, ${withFinding ? "fail" : "pass"}, 2 views and states with fewer than all modes, 0 retried`,
      ]);
      for (const kind of ["response", "answer"]) {
        assert.equal(lateRequests[kind] - started[kind], 44);
        assert.equal(lateClosures[kind] - closed[kind], 44);
      }
      outcomes.push({ report, command });
    }
    assert.deepEqual(outcomes[1], outcomes[0]);
  }
  assert.equal(externalRequests, outsideRequests);
}
test(lateRequestsKeepReportsAndExitStatus);

async function activeSurfaceRequestFailuresRemainLoadFindings() {
  const { result } = await execute("late", {
    address, readyPath: "/late.html",
    views: [{ name: "active", path: "/late.html?active", modes: ["default"] }],
  });
  assert.equal(result.passed, false);
  assert.equal(result.renders.length, 22);
  for (const render of result.renders) {
    assert.equal(render.rendered, true);
    assert.equal(render.findings.length, 1, JSON.stringify(render.findings));
    assert.ok(render.findings.every((finding) => finding.kind === "load"));
    assert.ok(render.findings.some((finding) => finding.values.source === "requestfailed"
      && finding.values.address === `${address}/network-failure`
      && finding.values.method === "GET" && finding.values.resource === "fetch"));
  }
}
test(activeSurfaceRequestFailuresRemainLoadFindings);

async function requestSurface(script, { refuse = false } = {}) {
  const directory = await mkdtemp(join(root, "request-surface-"));
  const css = await readFile(join(fixtures, "base.css"), "utf8");
  await writeFile(join(directory, "index.html"), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Requests</title><link rel="icon" href="data:,"><style>${css}</style><body><p>Reading</p><script>${script}</script></body></html>`);
  const pending = new Map();
  const instance = createServer((request, response) => {
    const url = new URL(request.url, "http://localhost");
    if (url.pathname === "/ready") {
      response.writeHead(200, { connection: "close" });
      response.end("Ready");
      if (refuse) instance.close();
    } else if (url.pathname === "/pending") {
      const id = url.searchParams.get("id");
      pending.set(id, (pending.get(id) ?? 0) + 1);
    } else if (url.pathname === "/started") {
      response.end(String(pending.get(url.searchParams.get("id")) ?? 0));
    } else if (url.pathname === "/network-failure") response.destroy();
    else if (url.pathname === "/redirect") {
      response.writeHead(302, { location: `${externalAddress}/unanswered` });
      response.end();
    } else {
      readFile(join(directory, "index.html")).then((body) => {
        response.writeHead(200, { "content-type": "text/html" });
        response.end(body);
      }, () => response.destroy());
    }
  });
  await new Promise((resolve) => instance.listen(0, "localhost", resolve));
  const origin = `http://localhost:${instance.address().port}`;
  return {
    options: { directory, address: origin, readyPath: "/ready", views: [{ name: "requests", path: "/index.html", modes: ["default"] }] },
    async close() {
      await new Promise((resolve) => { instance.close(resolve); instance.closeAllConnections(); });
    },
  };
}

async function cancelledReads(count, context) {
  const surface = await requestSurface(`
    (async () => {
      const id = crypto.randomUUID();
      const controllers = Array.from({ length: ${count} }, () => new AbortController());
      const reads = controllers.map((controller) => fetch('/pending?id=' + id, { signal: controller.signal }).catch((error) => {
        if (error.name !== 'AbortError') throw error;
      }));
      while (Number(await (await fetch('/started?id=' + id)).text()) !== controllers.length) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      for (const controller of controllers) controller.abort();
      await Promise.all(reads);
      document.querySelector('p').textContent = 'Cancelled ${count} reads';
    })();
  `);
  try {
    const { result, lines } = await execute("requests", surface.options);
    assert.equal(result.passed, true, JSON.stringify(result.findings));
    assert.equal(result.renders.length, 22);
    assert.deepEqual(result.findings, []);
    for (const render of result.renders) {
      assert.equal(render.rendered, true);
      assert.equal(render.cancelled, count);
      assert.deepEqual(render.findings, []);
    }
    assert.equal(lines.at(-1), `Total: 22 renders, 0 showed nothing, 0 findings, ${22 * count} cancelled, pass, 1 views and states with fewer than all modes, 0 retried`);
    context.diagnostic(`${count} page-cancelled reads per render, ${22 * count} cancelled in total, no findings`);
  } finally { await surface.close(); }
}

async function onePageCancelledReadHasNoFinding(context) {
  await cancelledReads(1, context);
}
test(onePageCancelledReadHasNoFinding);

async function threePageCancelledReadsHaveNoFindings(context) {
  await cancelledReads(3, context);
}
test(threePageCancelledReadsHaveNoFindings);

async function unansweredRequestsProduceOneFinding(context) {
  const outsideRequests = externalRequests;
  for (const target of [`${externalAddress}/unanswered`, "/redirect"]) {
    const surface = await requestSurface(`fetch(${JSON.stringify(target)}).catch(() => {});`);
    try {
      const { result } = await execute("requests", surface.options);
      assert.equal(result.passed, false);
      assert.equal(result.renders.length, 22);
      for (const render of result.renders) {
        assert.equal(render.rendered, true);
        assert.equal(render.cancelled, 0);
        assert.equal(render.findings.length, 1, JSON.stringify(render.findings));
        assert.equal(render.findings[0].kind, "load");
        assert.equal(render.findings[0].values.source, "unanswered-request");
        assert.equal(render.findings[0].values.address, `${externalAddress}/unanswered`);
      }
      context.diagnostic(`${target.startsWith("/") ? "Redirected" : "Direct"} unanswered request produces one load finding per render`);
    } finally { await surface.close(); }
  }
  assert.equal(externalRequests, outsideRequests);
}
test(unansweredRequestsProduceOneFinding);

async function surfaceSocketRequiresOriginNetworkPermission(context) {
  const browser = await chromium.launch();
  try {
    const isolated = await browser.newContext();
    await isolated.route("**/*", async (route) => {
      await route.fulfill({ response: await route.fetch() });
    });
    await isolated.routeWebSocket("**/*", (socket) => socket.connectToServer());
    const page = await isolated.newPage();
    const messages = [];
    page.on("console", (message) => { if (message.type() === "error") messages.push(message.text()); });
    const connections = socketConnections;
    await page.goto(`${address}/socket.html`);
    await page.waitForFunction(() => document.body.dataset.socket === "error");
    assert.equal(socketConnections, connections);
    assert.equal(await page.locator("#message").textContent(), "Connecting");
    assert.equal(messages.length, 1, JSON.stringify(messages));
    assert.match(messages[0], /WebSocket.*(?:local|loopback|permission)/i);
    context.diagnostic(messages[0]);
  } finally { await browser.close(); }
}
test(surfaceSocketRequiresOriginNetworkPermission);

async function surfaceSocketWritesItsFirstMessageIntoTheRender() {
  const connections = socketConnections;
  const { result } = await execute("socket", {
    address, readyPath: "/socket.html",
    views: [{ name: "socket", path: "/socket.html", states: [{
      name: "received", steps: [{ action: "wait", text: "Socket ready" }],
    }] }],
  });
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.deepEqual(result.findings, []);
  assert.equal(result.renders.length, 68);
  assert.equal(socketConnections - connections, 68);
  for (const state of ["default", "received"]) {
    const renders = result.renders.filter((render) => render.state === state);
    assertMatrix({ renders });
    assert.ok(renders.every((render) => render.hasContent && render.cancelled === 0));
  }
}
test(surfaceSocketWritesItsFirstMessageIntoTheRender);

async function socketToAnotherAddressKeepsOneLoadFinding() {
  const outsideRequests = externalRequests;
  const connections = socketConnections;
  const target = `${externalAddress.replace("http:", "ws:")}/socket`;
  const { result } = await execute("socket", {
    address, readyPath: "/socket.html",
    views: [{ name: "socket", path: `/socket.html?address=${encodeURIComponent(`${externalAddress}/socket`)}` }],
  });
  assertMatrix(result);
  assert.equal(result.passed, false);
  assert.equal(result.findings.length, 34);
  for (const render of result.renders) {
    assert.equal(render.findings.length, 1, JSON.stringify(render.findings));
    assert.equal(render.hasContent, true);
    assert.equal(render.cancelled, 0);
    const finding = render.findings[0];
    assert.equal(finding.kind, "load");
    assert.deepEqual(finding.values, { source: "unanswered-request", method: "GET", address: target, resource: "websocket" });
  }
  assert.equal(externalRequests, outsideRequests);
  assert.equal(socketConnections, connections);
}
test(socketToAnotherAddressKeepsOneLoadFinding);

async function unfetchableSurfaceRequestsProduceOneFinding(context) {
  const surface = await requestSurface('fetch("/network-failure").catch(() => {});');
  try {
    const { result } = await execute("requests", surface.options);
    assert.equal(result.passed, false);
    assert.equal(result.renders.length, 22);
    for (const render of result.renders) {
      assert.equal(render.rendered, true);
      assert.equal(render.cancelled, 0);
      assert.equal(render.findings.length, 1, JSON.stringify(render.findings));
      const finding = render.findings[0];
      assert.equal(finding.kind, "load");
      assert.equal(finding.values.source, "requestfailed");
      assert.equal(finding.values.address, `${surface.options.address}/network-failure`);
      assert.match(finding.values.message, /socket hang up|ECONNRESET/);
    }
    context.diagnostic("Unfetchable surface request produces one load finding per render");
  } finally { await surface.close(); }
}
test(unfetchableSurfaceRequestsProduceOneFinding);

async function refusedConnectionsRemainRequestFailures(context) {
  const surface = await requestSurface("", { refuse: true });
  try {
    const { result } = await execute("requests", surface.options);
    assert.equal(result.passed, false);
    assert.equal(result.renders.length, 22);
    assert.equal(result.retriedCount, 0);
    for (const render of result.renders) {
      assert.equal(render.retried, false);
      assert.equal(render.rendered, false);
      assert.equal(render.cancelled, 0);
      const failures = render.findings.filter((finding) => finding.values.source === "requestfailed");
      assert.equal(failures.length, 1, JSON.stringify(render.findings));
      assert.equal(failures[0].kind, "load");
      assert.match(failures[0].values.message, /ECONNREFUSED/);
    }
    context.diagnostic("Refused connections remain requestfailed load findings");
  } finally { await surface.close(); }
}
test(refusedConnectionsRemainRequestFailures);

async function cancelledDocumentNavigationRemainsAFinding(context) {
  const surface = await requestSurface(`
    addEventListener('load', async () => {
      const id = crypto.randomUUID();
      location.href = '/pending?id=' + id;
      while (Number(await (await fetch('/started?id=' + id)).text()) !== 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      window.stop();
    });
  `);
  try {
    const { result } = await execute("requests", surface.options);
    assert.equal(result.passed, false);
    assert.equal(result.renders.length, 22);
    for (const render of result.renders) {
      assert.equal(render.cancelled, 0);
      const failures = render.findings.filter((finding) => finding.values.source === "requestfailed");
      assert.equal(failures.length, 1, JSON.stringify(render.findings));
      assert.equal(failures[0].kind, "load");
      assert.equal(failures[0].values.resource, "document");
      assert.equal(failures[0].values.message, "net::ERR_ABORTED");
    }
    context.diagnostic("Cancelled document navigation remains a requestfailed load finding with net::ERR_ABORTED");
  } finally { await surface.close(); }
}
test(cancelledDocumentNavigationRemainsAFinding);

async function commandBuildsAndServesFiles() {
  const surface = await surfaceFor("clean", {
    build: `${JSON.stringify(process.execPath)} -e "process.stdout.write('Surface ready')"`,
    start: undefined, address: "http://localhost:0",
  });
  const result = await runCli(["--surface", surface, "--out", join(root, "self-served"), "--jobs", "1"]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /34 renders, 0 showed nothing, 0 findings, 0 cancelled, pass/);
}
test(commandBuildsAndServesFiles);

function nodeCommand(source) {
  return `${JSON.stringify(process.execPath)} -e '${source.replaceAll("'", "'\\''")}'`;
}

async function temporaryBuildSurface(options = {}) {
  const directory = await mkdtemp(join(root, "build-surface-"));
  await writeFile(join(directory, "index.html"), "Ready");
  const filename = await surfaceFor("built", {
    directory, build: nodeCommand("process.stdout.write('Built')"),
    start: undefined, address: "http://localhost:0", readyPath: "/index.html",
    views: [{ name: "built", path: "/index.html", modes: ["default"] }],
    ...options,
  });
  return { filename, directory };
}

async function buildBoundsRequireWholeMilliseconds(context) {
  for (const buildMs of [null, false, "1000", {}, [], -1, 0, 999, 1000.5, 1800001]) {
    const { filename } = await temporaryBuildSurface({ buildMs });
    await assert.rejects(readSurface(filename), (error) => {
      assert.match(error.message, /Surface Test surface buildMs.*whole number from 1000 to 1800000/);
      context.diagnostic(error.message);
      return true;
    });
  }
  for (const buildMs of [1000, 1800000]) {
    const { filename } = await temporaryBuildSurface({ buildMs });
    assert.equal((await readSurface(filename)).buildMs, buildMs);
  }
}
test(buildBoundsRequireWholeMilliseconds);

async function readinessBoundsRequireWholeMilliseconds(context) {
  for (const readyMs of [null, false, true, "1000", {}, [], -1, 0, 999, 1000.5, 120000.5, 120001]) {
    const { filename } = await temporaryBuildSurface({ readyMs });
    for (const read of [readSurface, readConfiguredSurface]) {
      await assert.rejects(read(filename), (error) => {
        assert.equal(error.message, "Surface Test surface readyMs must be a whole number from 1000 to 120000");
        context.diagnostic(error.message);
        return true;
      });
    }
  }
  for (const readyMs of [1000, 120000]) {
    const { filename } = await temporaryBuildSurface({ readyMs });
    for (const read of [readSurface, readConfiguredSurface]) {
      assert.equal((await read(filename)).readyMs, readyMs);
    }
  }
}
test(readinessBoundsRequireWholeMilliseconds);

async function delayedReadySurface(options = {}) {
  const reservation = createServer();
  await new Promise((resolve) => reservation.listen(0, "localhost", resolve));
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));
  return surfaceFor("clean", {
    start: `${JSON.stringify(process.execPath)} ${JSON.stringify(join(fixtures, "delayed-ready.mjs"))} ${port}`,
    address: `http://localhost:${port}`, readyPath: "/ready",
    views: [{ name: "clean", path: "/clean.html", modes: ["default"] }],
    ...options,
  });
}

async function smallerReadinessBoundReportsLoadWithoutRendering() {
  const filename = await delayedReadySurface({ readyMs: 1000 });
  const out = join(root, `readiness-timeout-${sequence}`);
  const started = Date.now();
  const command = await runCli(["--surface", filename, "--out", out]);
  assert.equal(command.code, 1, command.stderr + command.stdout);
  assert.ok(Date.now() - started >= 1000);
  const result = JSON.parse(await readFile(join(out, "result.json"), "utf8"));
  assert.equal(result.passed, false);
  assert.equal(result.readyMs, 1000);
  assert.equal(result.buildMs, LIMITS.buildMs);
  assert.deepEqual(result.renders, []);
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].kind, "load");
  assert.equal(result.findings[0].values.source, "surface");
  assert.equal(result.findings[0].values.message, "Surface did not become ready at /ready");
}
test(smallerReadinessBoundReportsLoadWithoutRendering);

async function largerReadinessBoundRendersAfterDelayedStart() {
  const filename = await delayedReadySurface({ readyMs: 5000 });
  const out = join(root, `delayed-readiness-${sequence}`);
  const started = Date.now();
  const command = await runCli(["--surface", filename, "--out", out]);
  assert.equal(command.code, 0, command.stderr + command.stdout);
  assert.ok(Date.now() - started >= 2000);
  const result = JSON.parse(await readFile(join(out, "result.json"), "utf8"));
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.equal(result.readyMs, 5000);
  assert.equal(result.buildMs, LIMITS.buildMs);
  assert.equal(result.limits.readyMs, 15000);
  assert.equal(result.renders.length, 22);
  assert.ok(result.renders.every((render) => render.rendered && render.hasContent));
  assert.deepEqual(result.findings, []);
}
test(largerReadinessBoundRendersAfterDelayedStart);

async function surfacesWithoutReadinessBoundUseTheCommonWait() {
  const filename = await delayedReadySurface();
  for (const read of [readSurface, readConfiguredSurface]) {
    assert.equal((await read(filename)).readyMs, undefined);
  }
  assert.equal(LIMITS.readyMs, 15000);
  const out = join(root, `default-readiness-${sequence}`);
  const started = Date.now();
  const command = await runCli(["--surface", filename, "--out", out]);
  assert.equal(command.code, 0, command.stderr + command.stdout);
  assert.ok(Date.now() - started >= 2000);
  const result = JSON.parse(await readFile(join(out, "result.json"), "utf8"));
  assert.equal(result.readyMs, LIMITS.readyMs);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.equal(result.renders.length, 22);
  assert.ok(result.renders.every((render) => render.rendered && render.hasContent));
  assert.deepEqual(result.findings, []);
}
test(surfacesWithoutReadinessBoundUseTheCommonWait);

async function outputsRequireBuildAndOneToSixteenPaths(context) {
  for (const outputs of [null, false, "dist", {}, [], Array.from({ length: 17 }, (_, index) => `dist-${index}`), [null], [1], [""], [" "]]) {
    const { filename } = await temporaryBuildSurface({ outputs });
    await assert.rejects(readSurface(filename), (error) => {
      assert.match(error.message, /Surface Test surface outputs.*(one to sixteen paths|nonempty string)/);
      context.diagnostic(error.message);
      return true;
    });
  }
  const { filename } = await temporaryBuildSurface({ build: undefined, outputs: ["dist"] });
  await assert.rejects(readSurface(filename), (error) => {
    assert.match(error.message, /Surface Test surface outputs requires a build command/);
    context.diagnostic(error.message);
    return true;
  });
  const outputs = Array.from({ length: 16 }, (_, index) => `dist-${index}/nested`);
  const valid = await temporaryBuildSurface({ outputs });
  assert.deepEqual((await readSurface(valid.filename)).outputs, outputs);
}
test(outputsRequireBuildAndOneToSixteenPaths);

async function outputsStayInsideTheSurfaceAndOutsideDependencies(context) {
  for (const output of [root, "C:\\output", "../outside", "nested/../../outside", ".", "nested/..", "node_modules", "dist/node_modules", "node_modules/pkg/dist", "dist/node_modules/../cache"]) {
    const { filename } = await temporaryBuildSurface({ outputs: [output] });
    await assert.rejects(readSurface(filename), (error) => {
      assert.match(error.message, /Surface Test surface outputs.*(relative paths inside|node_modules)/);
      context.diagnostic(error.message);
      return true;
    });
  }
  for (const target of [root, join(root, "absent-outside")]) {
    for (const output of ["linked", "linked/nested/output"]) {
      const { filename, directory } = await temporaryBuildSurface({ outputs: [output] });
      await symlink(target, join(directory, "linked"));
      await assert.rejects(readSurface(filename), (error) => {
        assert.match(error.message, /Surface Test surface outputs.*inside the surface directory after resolving links/);
        context.diagnostic(error.message);
        return true;
      });
    }
  }
  for (const target of [".", "node_modules/pkg"]) {
    const { filename, directory } = await temporaryBuildSurface({ outputs: ["linked"] });
    await mkdir(join(directory, "node_modules/pkg"), { recursive: true });
    await symlink(target, join(directory, "linked"));
    await assert.rejects(readSurface(filename), (error) => {
      assert.match(error.message, /Surface Test surface outputs.*(directory itself|node_modules)/);
      context.diagnostic(error.message);
      return true;
    });
  }
}
test(outputsStayInsideTheSurfaceAndOutsideDependencies);

async function surfaceBuildCanExceedTheCommonBound(context) {
  const duration = LIMITS.buildMs + 1000;
  const { filename } = await temporaryBuildSurface({
    build: nodeCommand(`setTimeout(() => process.stdout.write('Built'), ${duration})`),
    buildMs: duration + 10000,
  });
  const surface = await readSurface(filename);
  const started = Date.now();
  const service = await startSurface(surface);
  try {
    assert.ok(Date.now() - started >= duration);
    assert.equal(await (await fetch(new URL("/index.html", service.address))).text(), "Ready");
  } finally { await service.close(); }
  context.diagnostic(`Build completed within ${surface.buildMs} ms after exceeding ${LIMITS.buildMs} ms`);
}
test(surfaceBuildCanExceedTheCommonBound);

async function smallerBuildBoundIsReportedWithRemovedOutputs(context) {
  const { filename, directory } = await temporaryBuildSurface({
    build: nodeCommand(`setTimeout(() => process.stdout.write('Built'), ${LIMITS.buildMs + 1000})`), buildMs: 1000,
    outputs: ["old.txt", "absent"],
  });
  await writeFile(join(directory, "old.txt"), "Old output");
  const out = join(root, `build-timeout-${sequence}`);
  const command = await runCli(["--surface", filename, "--out", out]);
  assert.equal(command.code, 1, command.stderr + command.stdout);
  const result = JSON.parse(await readFile(join(out, "result.json"), "utf8"));
  assert.equal(result.passed, false);
  assert.equal(result.renders.length, 0);
  assert.equal(result.buildMs, 1000);
  assert.deepEqual(result.outputs, ["old.txt"]);
  assert.equal(result.findings.length, 1);
  assert.match(result.findings[0].values.message, /Surface Test surface build did not succeed: timed out after 1000 ms/);
  await assert.rejects(readFile(join(directory, "old.txt")), { code: "ENOENT" });
  context.diagnostic(result.findings[0].values.message);
}
test(smallerBuildBoundIsReportedWithRemovedOutputs);

async function removedOutputsAreRebuiltBeforeTheStartServesThem() {
  const outputs = ["dist", "old.txt", "linked.txt", "absent"];
  const html = (await readFile(join(fixtures, "clean.html"), "utf8"))
    .replace('<link rel="stylesheet" href="/base.css">', `<style>${await readFile(join(fixtures, "base.css"), "utf8")}</style>`)
    .replace("<h1>Surface</h1>", "<h1>Fresh build</h1>");
  const reservation = createServer();
  await new Promise((resolve) => reservation.listen(0, "localhost", resolve));
  const origin = `http://localhost:${reservation.address().port}`;
  await new Promise((resolve) => reservation.close(resolve));
  const { filename, directory } = await temporaryBuildSurface({
    buildMs: 3000, outputs,
    build: nodeCommand(`
      const fs = require('node:fs');
      const assert = require('node:assert/strict');
      for (const path of ${JSON.stringify(outputs)}) assert.equal(fs.existsSync(path), false, path);
      assert.equal(fs.readFileSync('keep.txt', 'utf8'), 'Keep beside outputs');
      fs.mkdirSync('dist');
      fs.writeFileSync('dist/index.html', ${JSON.stringify(html)});
    `),
    start: nodeCommand(`
      const fs = require('node:fs');
      const http = require('node:http');
      const body = fs.readFileSync('dist/index.html');
      http.createServer((request, response) => {
        response.writeHead(200, { 'content-type': 'text/html' });
        response.end(body);
      }).listen(${new URL(origin).port}, 'localhost');
    `),
    address: origin,
    views: [{ name: "built", path: "/index.html", modes: ["default"], states: [{
      name: "fresh", steps: [{ action: "wait", text: "Fresh build" }],
    }] }],
  });
  await mkdir(join(directory, "dist/nested"), { recursive: true });
  await writeFile(join(directory, "dist/index.html"), "Stale output");
  await writeFile(join(directory, "dist/nested/stale.txt"), "Stale nested output");
  await writeFile(join(directory, "old.txt"), "Old output");
  await writeFile(join(directory, "keep.txt"), "Keep beside outputs");
  await symlink("keep.txt", join(directory, "linked.txt"));
  const out = join(root, `rebuilt-${sequence}`);
  const result = await checkSurface({ surface: filename, out }, () => {});
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.equal(result.renders.length, 44);
  assert.ok(result.renders.every((render) => render.rendered && render.hasContent));
  assert.equal(result.buildMs, 3000);
  assert.deepEqual(result.outputs, ["dist", "old.txt", "linked.txt"]);
  assert.deepEqual(JSON.parse(await readFile(join(out, "result.json"), "utf8")), result);
  assert.equal(await readFile(join(directory, "dist/index.html"), "utf8"), html);
  assert.equal(await readFile(join(directory, "keep.txt"), "utf8"), "Keep beside outputs");
  for (const path of ["dist/nested", "old.txt", "linked.txt", "absent"]) {
    await assert.rejects(readFile(join(directory, path)), { code: "ENOENT" });
  }
}
test(removedOutputsAreRebuiltBeforeTheStartServesThem);

async function outputLinksAreCheckedAgainBeforeCleanup() {
  const { filename, directory } = await temporaryBuildSurface({ outputs: ["keep.txt", "dist"] });
  await writeFile(join(directory, "keep.txt"), "Keep output");
  const surface = await readSurface(filename);
  await symlink(root, join(directory, "dist"));
  await assert.rejects(startSurface(surface), /Surface Test surface outputs.*inside the surface directory after resolving links/);
  assert.equal(await readFile(join(directory, "index.html"), "utf8"), "Ready");
  assert.equal(await readFile(join(directory, "keep.txt"), "utf8"), "Keep output");
}
test(outputLinksAreCheckedAgainBeforeCleanup);

async function surfacesWithoutBuildKeysKeepTheCommonBoundAndFiles() {
  const { filename, directory } = await temporaryBuildSurface();
  const out = join(root, `unchanged-build-${sequence}`);
  const html = '<!doctype html><html lang="en"><title>Ready</title><link rel="icon" href="data:,"><body style="font:16px sans-serif;color:black;background:white"><p>Ready</p></body></html>';
  await writeFile(join(directory, "index.html"), html);
  await writeFile(join(directory, "keep.txt"), "Keep output");
  const surface = await readSurface(filename);
  assert.equal(surface.buildMs, undefined);
  assert.equal(surface.outputs, undefined);
  const command = await runCli(["--surface", filename, "--out", out]);
  assert.equal(command.code, 0, command.stderr + command.stdout);
  const result = JSON.parse(await readFile(join(out, "result.json"), "utf8"));
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.equal(result.buildMs, LIMITS.buildMs);
  assert.deepEqual(result.outputs, []);
  assert.equal(await readFile(join(directory, "index.html"), "utf8"), html);
  assert.equal(await readFile(join(directory, "keep.txt"), "utf8"), "Keep output");
}
test(surfacesWithoutBuildKeysKeepTheCommonBoundAndFiles);

async function textClippedToNothingPasses() {
  const { result } = await execute("hidden-text");
  assertMatrix(result);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  const { result: visible } = await execute("hidden-text", {
    views: [{ name: "visible-clip", path: "/hidden-text.html?visible" }],
  });
  assertMatrix(visible);
  assert.equal(visible.passed, false);
  assert.deepEqual([...new Set(visible.findings.map((finding) => finding.kind))], ["sideways"]);
  assert.ok(visible.renders.every((render) => render.findings.some((finding) => finding.selector === "#inset")));
}
test(textClippedToNothingPasses);

async function scrollRowsContainSidewaysContent() {
  const { result } = await execute("scroll-row");
  assertMatrix(result);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  for (const variant of ["unscrolled", "wide"]) {
    const { result: overflow } = await execute("scroll-row", {
      views: [{ name: variant, path: `/scroll-row.html?${variant}` }],
    });
    assertMatrix(overflow);
    assert.equal(overflow.passed, false);
    assert.deepEqual([...new Set(overflow.findings.map((finding) => finding.kind))], ["sideways"]);
    assert.ok(overflow.renders.every((render) => render.findings.some((finding) => finding.selector === "html" && finding.values.width > finding.values.viewport)));
    if (variant === "wide") assert.ok(overflow.renders.every((render) => render.findings.some((finding) => finding.selector === "#row")));
  }
}
test(scrollRowsContainSidewaysContent);

async function tallFocusKeepsItsStartingEdgeVisible() {
  const { result } = await execute("tall-focus");
  assertMatrix(result);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  for (const render of result.renders.filter((render) => render.mode === "keyboard")) assert.deepEqual(render.focused, ["#panel"]);
  for (const variant of ["small", "unmarked"]) {
    const { result: focus } = await execute("tall-focus", {
      views: [{ name: variant, path: `/tall-focus.html?${variant}` }],
    });
    assertMatrix(focus);
    assert.equal(focus.passed, false);
    assert.deepEqual([...new Set(focus.findings.map((finding) => finding.kind))], ["focus"]);
    assert.equal(focus.findings.length, 4);
    assert.ok(focus.findings.every((finding) => finding.mode === "keyboard"));
    if (variant === "small") assert.ok(focus.findings.every((finding) => finding.selector === "#control" && finding.values.outside && finding.values.bottom > finding.values.viewportHeight));
    else assert.ok(focus.findings.every((finding) => finding.selector === "#panel" && !finding.values.visibleChange));
  }
}
test(tallFocusKeepsItsStartingEdgeVisible);

async function transparentControlRevealsItsKeyboardFocus() {
  const { result } = await execute("transparent-focus");
  assertMatrix(result);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.deepEqual(result.findings, []);
  for (const render of result.renders.filter((entry) => entry.mode === "keyboard")) {
    assert.deepEqual(render.focused, ["#control"]);
    assert.deepEqual(render.findings, []);
  }
}
test(transparentControlRevealsItsKeyboardFocus);

async function transparentControlWithoutVisibleFocusKeepsOneFinding() {
  const { result } = await execute("transparent-focus", {
    views: [{ name: "unmarked", path: "/transparent-focus.html?unmarked" }],
  });
  assertMatrix(result);
  assert.equal(result.passed, false);
  assert.equal(result.findings.length, 4);
  for (const render of result.renders.filter((entry) => entry.mode === "keyboard")) {
    assert.deepEqual(render.focused, ["#control"]);
    assert.equal(render.findings.length, 1);
    const finding = render.findings[0];
    assert.equal(finding.kind, "focus");
    assert.equal(finding.selector, "#control");
    assert.equal(finding.values.visibleChange, false);
    assert.equal(finding.values.outside, false);
  }
}
test(transparentControlWithoutVisibleFocusKeepsOneFinding);

async function visibleControlWithoutFocusMarkKeepsOneFinding() {
  const { result } = await execute("transparent-focus", {
    views: [{ name: "visible", path: "/transparent-focus.html?visible&unmarked" }],
  });
  assertMatrix(result);
  assert.equal(result.passed, false);
  assert.equal(result.findings.length, 4);
  for (const render of result.renders.filter((entry) => entry.mode === "keyboard")) {
    assert.deepEqual(render.focused, ["#control"]);
    assert.equal(render.findings.length, 1);
    const finding = render.findings[0];
    assert.equal(finding.kind, "focus");
    assert.equal(finding.selector, "#control");
    assert.equal(finding.values.visibleChange, false);
    assert.equal(finding.values.outside, false);
  }
}
test(visibleControlWithoutFocusMarkKeepsOneFinding);

async function clippedInputUsesItsVisibleControlFocusMark() {
  const { result } = await execute("clipped-focus");
  assertMatrix(result);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.deepEqual(result.findings, []);
  for (const render of result.renders.filter((entry) => entry.mode === "keyboard")) {
    assert.deepEqual(render.focused, ["#switch"]);
  }
}
test(clippedInputUsesItsVisibleControlFocusMark);

async function clippedInputWithoutControlFocusMarkKeepsOneFinding() {
  const { result } = await execute("clipped-focus", {
    views: [{ name: "unmarked", path: "/clipped-focus.html?unmarked" }],
  });
  assertMatrix(result);
  assert.equal(result.passed, false);
  assert.equal(result.findings.length, 4);
  for (const render of result.renders.filter((entry) => entry.mode === "keyboard")) {
    assert.deepEqual(render.focused, ["#switch"]);
    assert.equal(render.findings.length, 1);
    const finding = render.findings[0];
    assert.equal(finding.kind, "focus");
    assert.equal(finding.selector, "#switch");
    assert.equal(finding.values.visibleChange, false);
    assert.equal(finding.values.outside, false);
    assert.equal(finding.values.left, 16);
    assert.equal(finding.values.top, 16);
    assert.equal(finding.values.bottom, 80);
  }
}
test(clippedInputWithoutControlFocusMarkKeepsOneFinding);

async function visibleInputKeepsItsOwnFocusMeasurement() {
  for (const unmarked of [false, true]) {
    const { result } = await execute("clipped-focus", {
      views: [{ name: "visible", path: `/clipped-focus.html?visible${unmarked ? "&unmarked" : ""}` }],
    });
    assertMatrix(result);
    assert.equal(result.passed, !unmarked, JSON.stringify(result.findings));
    assert.equal(result.findings.length, unmarked ? 4 : 0);
    for (const render of result.renders.filter((entry) => entry.mode === "keyboard")) {
      assert.deepEqual(render.focused, ["#switch"]);
      assert.equal(render.findings.length, unmarked ? 1 : 0);
      for (const finding of render.findings) {
        assert.equal(finding.kind, "focus");
        assert.equal(finding.selector, "#switch");
        assert.equal(finding.values.visibleChange, false);
        assert.equal(finding.values.outside, false);
        assert.equal(finding.values.left, 24);
        assert.equal(finding.values.top, 24);
        assert.equal(finding.values.bottom, 72);
      }
    }
  }
}
test(visibleInputKeepsItsOwnFocusMeasurement);

async function modalFocusIncludesTheInitiallyFocusedControl() {
  const { result } = await execute("modal-focus");
  assertMatrix(result);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  for (const render of result.renders.filter((entry) => entry.mode === "keyboard")) {
    assert.deepEqual([...render.focused].sort(), ["#first", "#second", "#third"]);
  }
}
test(modalFocusIncludesTheInitiallyFocusedControl);

async function modalFocusReportsOnlyTheUnmarkedControl() {
  const { result } = await execute("modal-focus", {
    views: [{ name: "unmarked", path: "/modal-focus.html?unmarked" }],
  });
  assertMatrix(result);
  assert.equal(result.passed, false);
  assert.equal(result.findings.length, 4);
  for (const finding of result.findings) {
    assert.equal(finding.kind, "focus");
    assert.equal(finding.mode, "keyboard");
    assert.equal(finding.selector, "#first");
    assert.equal(finding.values.visibleChange, false);
    assert.equal(finding.values.outside, false);
  }
  for (const render of result.renders.filter((entry) => entry.mode === "keyboard")) {
    assert.deepEqual([...render.focused].sort(), ["#first", "#second", "#third"]);
    assert.equal(render.findings.length, 1);
  }
}
test(modalFocusReportsOnlyTheUnmarkedControl);

async function nonmodalFocusStillExpectsBackgroundControls() {
  const { result } = await execute("modal-focus", {
    views: [{ name: "nonmodal", path: "/modal-focus.html?nonmodal" }],
  });
  assertMatrix(result);
  assert.equal(result.passed, false);
  assert.equal(result.findings.length, 4);
  for (const finding of result.findings) {
    assert.equal(finding.kind, "focus");
    assert.equal(finding.mode, "keyboard");
    assert.equal(finding.selector, "#behind");
    assert.equal(finding.values.message, "Element was not reached by Tab");
  }
  for (const render of result.renders.filter((entry) => entry.mode === "keyboard")) {
    assert.deepEqual([...render.focused].sort(), ["#background", "#first", "#second", "#third"]);
    assert.equal(render.findings.length, 1);
  }
}
test(nonmodalFocusStillExpectsBackgroundControls);

async function modalFocusTraversesShadowRoots() {
  const { result } = await execute("modal-focus", {
    views: [{ name: "shadow", path: "/modal-focus.html?shadow" }],
  });
  assertMatrix(result);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  for (const render of result.renders.filter((entry) => entry.mode === "keyboard")) {
    assert.deepEqual([...render.focused].sort(), ["#first", "#second", "#third"]);
  }
}
test(modalFocusTraversesShadowRoots);

async function modalFocusUsesTheTopmostDialog() {
  const { result } = await execute("modal-focus", {
    views: [{ name: "stacked", path: "/modal-focus.html?stacked" }],
  });
  assertMatrix(result);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  for (const render of result.renders.filter((entry) => entry.mode === "keyboard")) {
    assert.deepEqual([...render.focused].sort(), ["#first", "#second", "#third"]);
  }
}
test(modalFocusUsesTheTopmostDialog);

function refusalView(parameters = "", expects) {
  const refused = `${files.address}/denied?token=a.b`;
  return {
    name: "refusal",
    path: `/expected-answer.html?address=${encodeURIComponent(refused)}${parameters}`,
    ...(expects === undefined ? {} : { expects }),
  };
}

function refusalExpectation() {
  return { method: "GET", pattern: `${files.address}/denied?token=a.b`, status: 404 };
}

async function declaredRefusalResponsesPass() {
  const { result } = await execute("expected-answer", {
    views: [refusalView("&initial", [refusalExpectation()])],
  });
  assertMatrix(result);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
}
test(declaredRefusalResponsesPass);

async function statesDeclareTheirOwnRefusalResponses() {
  const { result } = await execute("expected-answer", {
    views: [{
      ...refusalView(),
      states: [{ name: "refused", expects: [refusalExpectation()], steps: [
        { action: "click", selector: "#request" },
        { action: "wait", text: "Not found" },
      ] }],
    }],
  });
  assert.equal(result.renders.length, 68);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.ok(result.renders.every((render) => render.rendered));
  assert.deepEqual([...new Set(result.renders.map((render) => render.state))], ["default", "refused"]);
}
test(statesDeclareTheirOwnRefusalResponses);

async function missingRefusalResponsesNameTheirExpectation() {
  const entry = refusalExpectation();
  const { result } = await execute("expected-answer", {
    views: [{ ...refusalView("", [entry]), states: [{ name: "ready", steps: [{ action: "wait", text: "Ready" }] }] }],
  });
  assert.equal(result.renders.length, 68);
  assert.equal(result.passed, false);
  assert.ok(result.renders.every((render) => render.rendered));
  assert.equal(result.findings.length, 34);
  for (const finding of result.findings) {
    assert.equal(finding.kind, "load");
    assert.equal(finding.state, "default");
    assert.deepEqual(finding.values, { source: "unmatched-expectation", ...entry });
  }
  assert.ok(result.renders.filter((render) => render.state === "ready").every((render) => render.findings.length === 0));
}
test(missingRefusalResponsesNameTheirExpectation);

async function undeclaredRefusalsAndApplicationErrorsRemainFindings() {
  const second = `${files.address}/another-denial`;
  const { result } = await execute("expected-answer", {
    views: [refusalView(`&initial&second=${encodeURIComponent(second)}&console`, [refusalExpectation()])],
  });
  assertMatrix(result);
  assert.equal(result.passed, false);
  assert.deepEqual([...new Set(result.findings.map((finding) => finding.kind))], ["load"]);
  for (const render of result.renders) {
    assert.ok(render.findings.some((finding) => finding.values.source === "response" && finding.values.address === second && finding.values.status === 404));
    assert.ok(render.findings.some((finding) => finding.values.source === "console" && finding.values.location.url === second));
    assert.ok(render.findings.some((finding) => finding.values.source === "console" && finding.values.message === "Access was refused"));
    assert.ok(!render.findings.some((finding) => finding.values.source === "unmatched-expectation" || finding.values.address === refusalExpectation().pattern || finding.values.location?.url === refusalExpectation().pattern));
  }
}
test(undeclaredRefusalsAndApplicationErrorsRemainFindings);

async function refusalExpectationsRequireMethodPatternAndStatus() {
  for (const entry of [
    { ...refusalExpectation(), method: "POST" },
    { ...refusalExpectation(), pattern: `${files.address}/denied?token=a*b/extra` },
    { ...refusalExpectation(), status: 401 },
  ]) {
    const { result } = await execute("expected-answer", {
      views: [refusalView("&initial", [entry])],
    });
    assertMatrix(result);
    assert.equal(result.passed, false);
    assert.deepEqual([...new Set(result.findings.map((finding) => finding.kind))], ["load"]);
    for (const render of result.renders) {
      assert.ok(render.findings.some((finding) => finding.values.source === "response" && finding.values.status === 404));
      assert.ok(render.findings.some((finding) => finding.values.source === "console" && finding.values.location.url === refusalExpectation().pattern));
      assert.ok(render.findings.some((finding) => finding.values.source === "unmatched-expectation" && finding.values.method === entry.method && finding.values.pattern === entry.pattern && finding.values.status === entry.status));
    }
  }
}
test(refusalExpectationsRequireMethodPatternAndStatus);

async function expectationFieldsAreStrict() {
  for (const expects of [
    {}, [null], [{ pattern: "http://localhost/*", status: 404 }],
    [{ method: "get", pattern: "http://localhost/*", status: 404 }],
    [{ method: "GET", pattern: "/denied", status: 404 }],
    [{ method: "GET", pattern: "http://localhost/*" }],
    ...[399, 600, 404.5, "404"].map((status) => [{ method: "GET", pattern: "http://localhost/*", status }]),
    [{ method: "GET", pattern: "http://localhost/*", status: 404, optional: true }],
  ]) {
    for (const view of [
      { name: "strict", path: "/clean.html", expects },
      { name: "strict", path: "/clean.html", states: [{ name: "ready", steps: [{ action: "wait", text: "Surface" }], expects }] },
    ]) {
      const surface = await surfaceFor("clean", { views: [view] });
      await assert.rejects(readSurface(surface), /must be|unknown field/);
    }
  }
  const surface = await surfaceFor("clean", { views: [{
    name: "strict", path: "/clean.html",
    expects: [400, 599].map((status) => ({ method: "GET", pattern: "http://localhost/a.b?x=*", status })),
  }] });
  const parsed = await readSurface(surface);
  for (const entry of parsed.views[0].expects) {
    assert.equal(entry.matcher.test("http://localhost/a.b?x=1"), true);
    assert.equal(entry.matcher.test("http://localhost/axb?x=1"), false);
    assert.equal(entry.matcher.test("http://localhost/a.b?x=1/extra"), true);
    assert.equal(entry.matcher.test("http://localhost/other/a.b?x=1"), false);
  }
}
test(expectationFieldsAreStrict);

async function viewAndStateAnswersUseTheSurfaceValidationRules() {
  const answer = join(root, "validation-answer.json");
  await writeFile(answer, JSON.stringify({ message: "Answer" }));
  const valid = { method: "GET", pattern: `${externalAddress}/validation`, file: "validation-answer.json" };
  const invalid = [
    { ...valid, unknown: true },
    { ...valid, method: "get" },
    { ...valid, pattern: "/validation" },
    { ...valid, file: "../" },
    ...[199, 600, 404.5, "404"].map((status) => ({ ...valid, status })),
    { ...valid, headers: { "content-type": 4 } },
  ];
  const emptyView = await surfaceFor("clean", { views: [{ name: "view-answers", path: "/clean.html", answers: [] }] });
  assert.deepEqual((await readSurface(emptyView)).views[0].answers, []);
  const emptyState = await surfaceFor("clean", { views: [{ name: "view-answers", path: "/clean.html", states: [{ name: "state-answers", steps: [{ action: "wait", text: "Surface" }], answers: [] }] }] });
  assert.deepEqual((await readSurface(emptyState)).views[0].states[0].answers, []);
  for (const level of ["view", "state"]) {
    for (const entry of invalid) {
      const view = level === "view"
        ? { name: "view-answers", path: "/clean.html", answers: [entry] }
        : { name: "view-answers", path: "/clean.html", states: [{ name: "state-answers", steps: [{ action: "wait", text: "Surface" }], answers: [entry] }] };
      const surface = await surfaceFor("clean", { views: [view] });
      const label = level === "view" ? "View view-answers answers" : "View view-answers state state-answers answers";
      await assert.rejects(readSurface(surface), new RegExp(`${label}.*(?:unknown field|must|Answer files)`));
    }
  }
}
test(viewAndStateAnswersUseTheSurfaceValidationRules);

async function clipboardWritesSucceedWithoutReadPermission() {
  const { result } = await execute("clipboard", { views: [{
    name: "clipboard", path: "/clipboard.html", states: [{ name: "copied", steps: [
      { action: "click", selector: "#copy" },
      { action: "wait", text: "Copied; clipboard read ungranted" },
    ] }],
  }] });
  assert.equal(result.renders.length, 68);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.ok(result.renders.every((render) => render.rendered));
  assert.deepEqual([...new Set(result.renders.map((render) => render.state))], ["default", "copied"]);
}
test(clipboardWritesSucceedWithoutReadPermission);

async function loadRetrySurface({ closes = 0, navigationDelayMs = 0, status = 200, documentStatus = 200, wide = false } = {}) {
  const body = await readFile(join(fixtures, "load-retry.html"));
  const requests = { document: 0, resource: 0, delayed: 0, interrupted: 0 };
  const timers = new Set();
  const instance = createServer((request, response) => {
    const path = new URL(request.url, "http://localhost").pathname;
    if (path === "/ready") { response.end("Ready"); return; }
    if (path === "/retry-resource.js") {
      if (++requests.resource <= closes) { response.destroy(); return; }
      response.writeHead(status, { "content-type": "text/javascript" });
      response.end();
      return;
    }
    if (path !== "/index.html") { response.writeHead(404); response.end(); return; }
    const visit = ++requests.document;
    const answer = () => {
      response.writeHead(documentStatus, { "content-type": "text/html" });
      response.end(body);
    };
    if (visit === 1 && navigationDelayMs) {
      requests.delayed++;
      const timer = setTimeout(() => { timers.delete(timer); answer(); }, navigationDelayMs);
      timers.add(timer);
      response.once("close", () => {
        if (!response.writableEnded) requests.interrupted++;
        clearTimeout(timer);
        timers.delete(timer);
      });
    } else answer();
  });
  await new Promise((resolve) => instance.listen(0, "localhost", resolve));
  return {
    requests,
    options: {
      address: `http://localhost:${instance.address().port}`, readyPath: "/ready",
      views: [{ name: "load-retry", path: `/index.html${wide ? "?wide" : ""}`, modes: ["default"] }],
    },
    async close() {
      for (const timer of timers) clearTimeout(timer);
      await new Promise((resolve) => { instance.close(resolve); instance.closeAllConnections(); });
    },
  };
}

async function closedApplicationRequestUsesTheSecondRender() {
  const surface = await loadRetrySurface({ closes: 1 });
  try {
    const { result, out, lines } = await execute("load-retry", surface.options, { jobs: 1 });
    assert.equal(result.passed, true, JSON.stringify(result.findings));
    assert.equal(result.renders.length, 22);
    assert.deepEqual(result.findings, []);
    assert.equal(result.retriedCount, 1);
    assert.equal(surface.requests.document, 23);
    assert.equal(surface.requests.resource, 23);
    const [render, ...following] = result.renders;
    assert.equal(render.retried, true);
    assert.equal(render.firstDeadlineStep, null);
    assert.equal(render.firstLoadFailure.cause, "connection-closed");
    assert.equal(render.firstLoadFailure.source, "requestfailed");
    assert.equal(render.firstLoadFailure.method, "GET");
    assert.equal(render.firstLoadFailure.address, `${surface.options.address}/retry-resource.js`);
    assert.equal(render.firstLoadFailure.resource, "script");
    assert.match(render.firstLoadFailure.message, /socket hang up|ECONNRESET/);
    assert.ok(result.renders.every((entry) => entry.rendered && entry.hasContent && entry.cancelled === 0));
    assert.ok(following.every((entry) => !entry.retried && entry.firstLoadFailure === null));
    assert.equal(render.screenshot, "00001.png");
    assert.equal((await readdir(out)).filter((file) => file.endsWith(".png")).length, 22);
    assert.match(lines[0], /, 0 findings, 1 retried$/);
    assert.match(lines.at(-1), /, pass, 1 views and states with fewer than all modes, 1 retried$/);
  } finally { await surface.close(); }
}
test(closedApplicationRequestUsesTheSecondRender);

async function persistentlyClosedApplicationRequestKeepsItsFinding() {
  const surface = await loadRetrySurface({ closes: Infinity });
  try {
    const { result, lines } = await execute("load-retry", surface.options, { jobs: 2 });
    assert.equal(result.passed, false);
    assert.equal(result.renders.length, 22);
    assert.equal(result.retriedCount, 22);
    assert.equal(surface.requests.document, 44);
    assert.equal(surface.requests.resource, 44);
    for (const render of result.renders) {
      assert.equal(render.rendered, true);
      assert.equal(render.retried, true);
      assert.equal(render.firstDeadlineStep, null);
      assert.equal(render.firstLoadFailure.cause, "connection-closed");
      assert.equal(render.findings.length, 1, JSON.stringify(render.findings));
      assert.equal(render.findings[0].kind, "load");
      assert.equal(render.findings[0].values.source, "requestfailed");
      assert.equal(render.findings[0].values.address, `${surface.options.address}/retry-resource.js`);
      assert.match(render.findings[0].values.message, /socket hang up|ECONNRESET/);
    }
    assert.equal(result.findings.length, 22);
    assert.match(lines.at(-1), /, fail, 1 views and states with fewer than all modes, 22 retried$/);
  } finally { await surface.close(); }
}
test(persistentlyClosedApplicationRequestKeepsItsFinding);

async function reportedFindingsDoNotPreventTheSecondRenderOfAClosedRequest() {
  const surface = await loadRetrySurface({ closes: 1, wide: true });
  const reportedKinds = ["sideways", "cut", "contrast", "touch", "focus", "shift", "motion", "scale"];
  try {
    const { result, lines } = await execute("load-retry", { ...surface.options, reportedKinds }, { jobs: 1 });
    assert.equal(result.passed, true, JSON.stringify(result.findings));
    assert.equal(result.renders.length, 22);
    assert.equal(result.retriedCount, 1);
    assert.equal(surface.requests.document, 23);
    assert.equal(surface.requests.resource, 23);
    assert.equal(result.failingCount, 0);
    assert.equal(result.reportedCount, result.findings.length);
    assert.ok(result.findings.every((finding) => finding.kind !== "load"));
    assert.ok(result.findings.some((finding) => finding.kind === "sideways"));
    const [render, ...following] = result.renders;
    assert.equal(render.retried, true);
    assert.equal(render.firstDeadlineStep, null);
    assert.equal(render.firstLoadFailure.cause, "connection-closed");
    assert.equal(render.firstLoadFailure.source, "requestfailed");
    assert.equal(render.firstLoadFailure.method, "GET");
    assert.equal(render.firstLoadFailure.address, `${surface.options.address}/retry-resource.js`);
    assert.equal(render.firstLoadFailure.resource, "script");
    assert.match(render.firstLoadFailure.message, /socket hang up|ECONNRESET/);
    for (const entry of result.renders) {
      assert.equal(entry.rendered, true);
      assert.equal(entry.hasContent, true);
      assert.ok(entry.findings.some((finding) => finding.kind === "sideways"));
      assert.ok(entry.findings.every((finding) => reportedKinds.includes(finding.kind)));
    }
    assert.equal(following.length, 21);
    assert.ok(following.every((entry) => !entry.retried && entry.firstLoadFailure === null));
    assert.match(lines[0], /, 0 failing, 1 retried$/);
    assert.match(lines.at(-1), /, pass, 1 views and states with fewer than all modes, 1 retried$/);
  } finally { await surface.close(); }
}
test(reportedFindingsDoNotPreventTheSecondRenderOfAClosedRequest);

async function reportedFindingsKeepTheFindingOfAPersistentlyClosedRequest() {
  const surface = await loadRetrySurface({ closes: Infinity, wide: true });
  const reportedKinds = ["sideways", "cut", "contrast", "touch", "focus", "shift", "motion", "scale"];
  try {
    const { result, lines } = await execute("load-retry", { ...surface.options, reportedKinds }, { jobs: 2 });
    assert.equal(result.passed, false);
    assert.equal(result.renders.length, 22);
    assert.equal(result.retriedCount, 22);
    assert.equal(surface.requests.document, 44);
    assert.equal(surface.requests.resource, 44);
    assert.equal(result.failingCount, 22);
    assert.equal(result.reportedCount, result.findings.length - 22);
    for (const render of result.renders) {
      assert.equal(render.rendered, true);
      assert.equal(render.retried, true);
      assert.equal(render.firstDeadlineStep, null);
      assert.equal(render.firstLoadFailure.cause, "connection-closed");
      assert.equal(render.firstLoadFailure.source, "requestfailed");
      assert.equal(render.firstLoadFailure.address, `${surface.options.address}/retry-resource.js`);
      assert.ok(render.findings.some((finding) => finding.kind === "sideways"));
      const failingFindings = render.findings.filter((finding) => !reportedKinds.includes(finding.kind));
      assert.equal(failingFindings.length, 1, JSON.stringify(render.findings));
      assert.equal(failingFindings[0].kind, "load");
      assert.equal(failingFindings[0].values.source, "requestfailed");
      assert.equal(failingFindings[0].values.address, `${surface.options.address}/retry-resource.js`);
      assert.match(failingFindings[0].values.message, /socket hang up|ECONNRESET/);
    }
    assert.match(lines[0], /, 22 failing, 22 retried$/);
    assert.match(lines.at(-1), /, fail, 1 views and states with fewer than all modes, 22 retried$/);
  } finally { await surface.close(); }
}
test(reportedFindingsKeepTheFindingOfAPersistentlyClosedRequest);

async function failingFindingsOfAnotherKindPreventTheSecondRender() {
  const surface = await loadRetrySurface({ closes: Infinity, wide: true });
  try {
    const { result, lines } = await execute("load-retry", { ...surface.options, reportedKinds: ["contrast"] }, { jobs: 2 });
    assert.equal(result.passed, false);
    assert.equal(result.renders.length, 22);
    assert.equal(result.retriedCount, 0);
    assert.equal(surface.requests.document, 22);
    assert.equal(surface.requests.resource, 22);
    assert.equal(result.reportedCount, 0);
    assert.equal(result.failingCount, result.findings.length);
    for (const render of result.renders) {
      assert.equal(render.rendered, true);
      assert.equal(render.retried, false);
      assert.equal(render.firstDeadlineStep, null);
      assert.equal(render.firstLoadFailure, null);
      assert.ok(render.findings.some((finding) => finding.kind === "load" && finding.values.source === "requestfailed"), JSON.stringify(render.findings));
      assert.ok(render.findings.some((finding) => finding.kind === "sideways"), JSON.stringify(render.findings));
      assert.ok(render.findings.every((finding) => finding.kind !== "contrast"));
    }
    assert.match(lines[0], /, 0 retried$/);
    assert.match(lines.at(-1), /, fail, 1 views and states with fewer than all modes, 0 retried$/);
  } finally { await surface.close(); }
}
test(failingFindingsOfAnotherKindPreventTheSecondRender);

async function navigationTimeoutUsesTheSecondRender() {
  const surface = await loadRetrySurface({ navigationDelayMs: LIMITS.navigationMs * 2 });
  try {
    const { result, lines } = await execute("load-retry", surface.options, { jobs: 1, renderMs: LIMITS.navigationMs * 4 });
    assert.equal(result.passed, true, JSON.stringify(result.findings));
    assert.equal(result.renders.length, 22);
    assert.deepEqual(result.findings, []);
    assert.equal(result.retriedCount, 1);
    assert.equal(surface.requests.document, 23);
    assert.equal(surface.requests.resource, 22);
    assert.equal(surface.requests.delayed, 1);
    assert.equal(surface.requests.interrupted, 1);
    const [render, ...following] = result.renders;
    assert.equal(render.retried, true);
    assert.equal(render.firstDeadlineStep, null);
    assert.equal(render.firstLoadFailure.cause, "navigation-timeout");
    assert.ok(["render", "requestfailed"].includes(render.firstLoadFailure.source));
    assert.match(render.firstLoadFailure.message, /Timeout .* exceeded/i);
    assert.ok(result.renders.every((entry) => entry.rendered && entry.hasContent));
    assert.ok(following.every((entry) => !entry.retried && entry.firstLoadFailure === null));
    assert.match(lines.at(-1), /, pass, 1 views and states with fewer than all modes, 1 retried$/);
  } finally { await surface.close(); }
}
test(navigationTimeoutUsesTheSecondRender);

async function loadEventSurface({ holds = 1, blockedStep = 0 } = {}) {
  const body = await readFile(join(fixtures, "load-event.html"), "utf8");
  const requests = { document: 0, resource: 0, held: 0 };
  const instance = createServer((request, response) => {
    const url = new URL(request.url, "http://localhost");
    if (url.pathname === "/ready") { response.end("Ready"); return; }
    if (url.pathname === "/load-resource.js") {
      requests.resource++;
      response.writeHead(200, { "content-type": "text/javascript" });
      if (Number(url.searchParams.get("visit")) <= holds) {
        requests.held++;
        response.flushHeaders();
      } else response.end();
      return;
    }
    if (url.pathname !== "/index.html") { response.writeHead(404); response.end(); return; }
    const visit = ++requests.document;
    let document = body.replace("__VISIT__", String(visit));
    if (visit === blockedStep) document = document.replace("data-step-control", "data-step-control disabled");
    response.writeHead(200, { "content-type": "text/html" });
    response.end(document);
  });
  await new Promise((resolve) => instance.listen(0, "localhost", resolve));
  return {
    requests,
    options: {
      address: `http://localhost:${instance.address().port}`, readyPath: "/ready",
      views: [{ name: "load-event", path: "/index.html", modes: ["default"] }],
    },
    async close() {
      await new Promise((resolve) => { instance.close(resolve); instance.closeAllConnections(); });
    },
  };
}

async function answeredNavigationUsesTheSecondRenderWhenLoadIsPending() {
  const navigationMs = 2000;
  const surface = await loadEventSurface();
  try {
    const { result, out, lines } = await execute("load-event", surface.options, { jobs: 1, navigationMs });
    assert.equal(result.passed, true, JSON.stringify(result.findings));
    assert.equal(result.renders.length, 22);
    assert.deepEqual(result.findings, []);
    assert.equal(result.retriedCount, 1);
    assert.deepEqual(surface.requests, { document: 23, resource: 23, held: 1 });
    const [render, ...following] = result.renders;
    assert.equal(render.retried, true);
    assert.equal(render.firstDeadlineStep, null);
    assert.equal(render.firstLoadFailure.cause, "navigation-load-timeout");
    assert.equal(render.firstLoadFailure.source, "render");
    assert.match(render.firstLoadFailure.message, new RegExp(`page.goto: Timeout ${navigationMs}ms exceeded`));
    assert.ok(result.renders.every((entry) => entry.rendered && entry.hasContent && entry.cancelled === 0));
    assert.ok(following.every((entry) => !entry.retried && entry.firstLoadFailure === null));
    assert.equal(render.screenshot, "00001.png");
    assert.equal((await readdir(out)).filter((file) => file.endsWith(".png")).length, 22);
    assert.match(lines[0], /, 0 findings, 1 retried$/);
    assert.match(lines.at(-1), /, pass, 1 views and states with fewer than all modes, 1 retried$/);
    assert.equal(result.limits.navigationMs, LIMITS.navigationMs);
  } finally { await surface.close(); }
}
test(answeredNavigationUsesTheSecondRenderWhenLoadIsPending);

async function answeredNavigationKeepsTheSecondLoadTimeoutFinding() {
  const navigationMs = 2000;
  const surface = await loadEventSurface({ holds: 2 });
  try {
    const { result, lines } = await execute("load-event", surface.options, { jobs: 1, navigationMs });
    assert.equal(result.passed, false);
    assert.equal(result.renders.length, 22);
    assert.equal(result.retriedCount, 1);
    assert.deepEqual(surface.requests, { document: 23, resource: 23, held: 2 });
    const [render, ...following] = result.renders;
    assert.equal(render.rendered, false);
    assert.equal(render.retried, true);
    assert.equal(render.firstDeadlineStep, null);
    assert.equal(render.firstLoadFailure.cause, "navigation-load-timeout");
    assert.equal(render.firstLoadFailure.source, "render");
    assert.equal(render.findings.length, 1, JSON.stringify(render.findings));
    assert.equal(render.findings[0].kind, "load");
    assert.equal(render.findings[0].values.source, "render");
    assert.match(render.findings[0].values.message, new RegExp(`page.goto: Timeout ${navigationMs}ms exceeded`));
    assert.deepEqual(result.findings, render.findings);
    assert.ok(following.every((entry) => entry.rendered && !entry.retried && entry.firstLoadFailure === null));
    assert.match(lines[0], /22 renders, 1 did not render, 1 showed nothing, 1 findings, 1 retried$/);
    assert.match(lines.at(-1), /, fail, 1 views and states with fewer than all modes, 1 retried$/);
  } finally { await surface.close(); }
}
test(answeredNavigationKeepsTheSecondLoadTimeoutFinding);

async function answeredNavigationThatLoadsInTimeDoesNotRetry() {
  const surface = await loadEventSurface({ holds: 0 });
  try {
    const { result, lines } = await execute("load-event", surface.options, { jobs: 1, navigationMs: 2000 });
    assert.equal(result.passed, true, JSON.stringify(result.findings));
    assert.equal(result.renders.length, 22);
    assert.deepEqual(result.findings, []);
    assert.equal(result.retriedCount, 0);
    assert.deepEqual(surface.requests, { document: 22, resource: 22, held: 0 });
    for (const render of result.renders) {
      assert.equal(render.rendered, true);
      assert.equal(render.retried, false);
      assert.equal(render.firstDeadlineStep, null);
      assert.equal(render.firstLoadFailure, null);
    }
    assert.match(lines.at(-1), /, 0 retried$/);
  } finally { await surface.close(); }
}
test(answeredNavigationThatLoadsInTimeDoesNotRetry);

async function stateStepTimeoutAfterNavigationDoesNotRetry() {
  const surface = await loadEventSurface({ holds: 0, blockedStep: 23 });
  try {
    const views = [{ ...surface.options.views[0], states: [{ name: "continue", steps: [{ action: "click", selector: "[data-step-control]" }] }] }];
    const { result, lines } = await execute("load-event", { ...surface.options, views }, { jobs: 1, navigationMs: 2000 });
    assert.equal(result.passed, false);
    assert.equal(result.renders.length, 44);
    assert.equal(result.retriedCount, 0);
    assert.deepEqual(surface.requests, { document: 44, resource: 44, held: 0 });
    const render = result.renders[22];
    assert.equal(render.state, "continue");
    assert.equal(render.rendered, false);
    assert.equal(render.findings.length, 1, JSON.stringify(render.findings));
    assert.equal(render.findings[0].kind, "load");
    assert.equal(render.findings[0].values.source, "render");
    assert.match(render.findings[0].values.message, new RegExp(`(?:locator|page).click: Timeout ${LIMITS.navigationMs}ms exceeded`));
    assert.deepEqual(result.findings, render.findings);
    for (const entry of result.renders) {
      assert.equal(entry.retried, false);
      assert.equal(entry.firstDeadlineStep, null);
      assert.equal(entry.firstLoadFailure, null);
    }
    assert.ok(result.renders.filter((entry) => entry !== render).every((entry) => entry.rendered));
    assert.match(lines.at(-1), /, 0 retried$/);
  } finally { await surface.close(); }
}
test(stateStepTimeoutAfterNavigationDoesNotRetry);

async function applicationErrorStatusDoesNotRetry() {
  for (const options of [{ status: 500 }, { documentStatus: 500 }]) {
    const surface = await loadRetrySurface(options);
    try {
      const { result } = await execute("load-retry", surface.options, { jobs: 2 });
      assert.equal(result.passed, false);
      assert.equal(result.renders.length, 22);
      assert.equal(result.retriedCount, 0);
      assert.equal(surface.requests.document, 22);
      for (const render of result.renders) {
        assert.equal(render.retried, false);
        assert.equal(render.firstLoadFailure, null);
        assert.ok(render.findings.some((finding) => finding.kind === "load" && finding.values.source === "response" && finding.values.status === 500), JSON.stringify(render.findings));
      }
    } finally { await surface.close(); }
  }
}
test(applicationErrorStatusDoesNotRetry);

async function loadAndLayoutFindingsDoNotRetry() {
  const surface = await loadRetrySurface({ closes: Infinity, wide: true });
  try {
    const { result } = await execute("load-retry", surface.options, { jobs: 2 });
    assert.equal(result.passed, false);
    assert.equal(result.renders.length, 22);
    assert.equal(result.retriedCount, 0);
    assert.equal(surface.requests.document, 22);
    assert.equal(surface.requests.resource, 22);
    for (const render of result.renders) {
      assert.equal(render.rendered, true);
      assert.equal(render.retried, false);
      assert.equal(render.firstLoadFailure, null);
      assert.ok(render.findings.some((finding) => finding.kind === "load" && finding.values.source === "requestfailed"), JSON.stringify(render.findings));
      assert.ok(render.findings.some((finding) => finding.kind === "sideways"), JSON.stringify(render.findings));
    }
  } finally { await surface.close(); }
}
test(loadAndLayoutFindingsDoNotRetry);

async function retrySurface({ stalls = 1, finding = false } = {}) {
  const directory = await mkdtemp(join(root, "retry-surface-"));
  const css = await readFile(join(fixtures, "base.css"), "utf8");
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Render page</title><link rel="icon" href="data:,"><style>${css}</style><body><svg id="panel" role="img" aria-label="Panel" style="width:200px;height:80px;background:blue"><rect width="100%" height="100%" fill="none" stroke="black"/></svg></body></html>`;
  await writeFile(join(directory, "index.html"), html);
  let visits = 0;
  const instance = createServer((request, response) => {
    if (request.url === "/ready") { response.end("Ready"); return; }
    if (request.url !== "/index.html") { response.writeHead(404); response.end(); return; }
    const stalled = ++visits <= stalls;
    readFile(join(directory, "index.html"), "utf8").then((body) => {
      if (stalled) body = body.replace("width:200px;height:80px;background:blue", "width:100px;height:80px;background:red")
        .replace("</body>", '<script>console.error("Page is busy"); addEventListener("load", () => setTimeout(() => { while (true) {} }, 0));</script></body>');
      else if (finding) body = body.replace("</body>", '<script>console.error("Page finding");</script></body>');
      response.writeHead(200, { "content-type": "text/html" });
      response.end(body);
    }, () => response.destroy());
  });
  await new Promise((resolve) => instance.listen(0, "localhost", resolve));
  return {
    options: {
      directory, address: `http://localhost:${instance.address().port}`, readyPath: "/ready",
      views: [{ name: "retry", path: "/index.html", modes: ["default"] }],
    },
    get visits() { return visits; },
    async close() {
      await new Promise((resolve) => { instance.close(resolve); instance.closeAllConnections(); });
    },
  };
}

async function renderDeadlineUsesTheSecondOutcome(context) {
  const surface = await retrySurface();
  try {
    const { result, out, lines } = await execute("retry", surface.options, { jobs: 1, renderMs: 30000 });
    assert.equal(result.passed, true, JSON.stringify(result.findings));
    assert.equal(result.renders.length, 22);
    assert.equal(surface.visits, 23);
    assert.equal(result.retriedCount, 1);
    assert.deepEqual(result.findings, []);
    const [retried, ...following] = result.renders;
    assert.equal(retried.retried, true);
    assert.ok(["navigation", "settle"].includes(retried.firstDeadlineStep));
    assert.ok(result.renders.every((render) => render.rendered && render.hasContent && render.cancelled === 0));
    assert.ok(following.every((render) => !render.retried && render.firstDeadlineStep === null));
    assert.equal(retried.screenshot, "00001.png");
    const screenshot = PNG.sync.read(await readFile(join(out, retried.screenshot)));
    const pixel = (20 * screenshot.width + 20) * 4;
    assert.deepEqual([...screenshot.data.subarray(pixel, pixel + 4)], [0, 0, 255, 255]);
    assert.equal((await readdir(out)).filter((file) => file.endsWith(".png")).length, 22);
    assert.deepEqual(lines, [
      "retry: 22 renders, 0 did not render, 0 showed nothing, 0 findings, 1 retried",
      "Total: 22 renders, 0 showed nothing, 0 findings, 0 cancelled, pass, 1 views and states with fewer than all modes, 1 retried",
    ]);
    context.diagnostic(lines.join("\n"));
  } finally { await surface.close(); }
}
test(renderDeadlineUsesTheSecondOutcome);

async function renderDeadlineRetriesOnlyOnce(context) {
  const surface = await retrySurface({ stalls: Infinity });
  try {
    const { result, out, lines } = await execute("retry", surface.options, { jobs: 2, renderMs: 3000 });
    assert.equal(result.passed, false);
    assert.equal(result.renders.length, 22);
    assert.equal(surface.visits, 44);
    assert.equal(result.retriedCount, 22);
    for (const render of result.renders) {
      assert.equal(render.retried, true);
      assert.ok(["navigation", "settle"].includes(render.firstDeadlineStep));
      assert.equal(render.rendered, false);
      assert.equal(render.screenshot, null);
      const deadlines = render.findings.filter((finding) => finding.values.source === "deadline");
      assert.equal(deadlines.length, 1, JSON.stringify(render.findings));
      assert.equal(deadlines[0].kind, "load");
      assert.equal(deadlines[0].values.milliseconds, 3000);
      assert.ok(["navigation", "settle"].includes(deadlines[0].values.step));
      assert.equal(render.findings.filter((finding) => finding.values.source === "console").length, 1);
    }
    assert.equal(result.findings.filter((finding) => finding.values.source === "deadline").length, 22);
    assert.equal((await readdir(out)).filter((file) => file.endsWith(".png")).length, 0);
    assert.match(lines[0], /, 22 retried$/);
    assert.match(lines.at(-1), /, fail, 1 views and states with fewer than all modes, 22 retried$/);
    context.diagnostic(lines.join("\n"));
  } finally { await surface.close(); }
}
test(renderDeadlineRetriesOnlyOnce);

async function otherFindingsDoNotRetryRenders(context) {
  const surface = await retrySurface({ stalls: 0, finding: true });
  try {
    const { result, lines } = await execute("retry", surface.options, { jobs: 2 });
    assert.equal(result.passed, false);
    assert.equal(result.renders.length, 22);
    assert.equal(surface.visits, 22);
    assert.equal(result.retriedCount, 0);
    for (const render of result.renders) {
      assert.equal(render.retried, false);
      assert.equal(render.firstDeadlineStep, null);
      assert.equal(render.rendered, true);
      assert.equal(render.findings.length, 1);
      assert.equal(render.findings[0].kind, "load");
      assert.equal(render.findings[0].values.source, "console");
      assert.equal(render.findings[0].values.message, "Page finding");
    }
    assert.equal(result.findings.length, 22);
    assert.match(lines[0], /, 0 retried$/);
    assert.match(lines.at(-1), /, fail, 1 views and states with fewer than all modes, 0 retried$/);
    context.diagnostic(lines.join("\n"));
  } finally { await surface.close(); }
}
test(otherFindingsDoNotRetryRenders);

async function parallelRetriesKeepMatrixOrderAndScreenshotNames(context) {
  const outcomes = [];
  for (const stalls of [0, 1]) {
    const surface = await retrySurface({ stalls });
    try {
      const { result, out, lines } = await execute("retry", {
        ...surface.options,
        views: [{ name: "retry", path: "/index.html", states: [{ name: "ready", steps: [{ action: "press", selector: "body", key: "Escape" }] }] }],
      }, { jobs: stalls ? 2 : 1, renderMs: 30000 });
      assert.equal(result.passed, true, JSON.stringify(result.findings));
      assert.equal(result.renders.length, 68);
      assert.equal(surface.visits, 68 + stalls);
      assert.equal(result.retriedCount, stalls);
      assert.deepEqual(result.renders.map((render) => render.screenshot), Array.from({ length: 68 }, (_, index) => `${String(index + 1).padStart(5, "0")}.png`));
      assert.equal((await readdir(out)).filter((file) => file.endsWith(".png")).length, 68);
      outcomes.push(result.renders.map(({ retried, firstDeadlineStep, ...render }) => render));
      context.diagnostic(lines.join("\n"));
    } finally { await surface.close(); }
  }
  assert.deepEqual(outcomes[1], outcomes[0]);
}
test(parallelRetriesKeepMatrixOrderAndScreenshotNames);

async function geometryWritesTheSecondRenderMeasurements(context) {
  const surface = await retrySurface();
  try {
    const geometryFile = `retry-geometry-${++sequence}.json`;
    const filename = await surfaceFor("retry", {
      ...surface.options, geometry: { file: geometryFile, widths: [390] },
      views: [{ name: "retry", path: "/index.html", parts: [{ name: "panel", selector: "#panel" }] }],
    });
    const lines = [];
    const result = await checkSurface({ surface: filename, writeGeometry: true, jobs: 1, renderMs: 30000 }, (line) => lines.push(line));
    assert.equal(result.passed, true, JSON.stringify(result.findings));
    assert.equal(result.renders.length, 1);
    assert.equal(surface.visits, 2);
    assert.equal(result.retriedCount, 1);
    const [render] = result.renders;
    assert.equal(render.retried, true);
    assert.ok(["navigation", "settle"].includes(render.firstDeadlineStep));
    assert.equal(render.screenshot, null);
    assert.deepEqual(render.geometry, [{
      part: "panel", selector: "#panel", matches: 1,
      values: { left: 16, top: 16, width: 200, height: 80, fontSize: 16, lineHeight: 24 },
    }]);
    assert.deepEqual(JSON.parse(await readFile(join(root, geometryFile), "utf8")), {
      version: 1, entries: [{ view: "retry", width: 390, part: "panel", selector: "#panel", values: render.geometry[0].values }],
    });
    assert.match(lines.at(-1), /, pass, 0 views and states with fewer than all modes, 1 retried$/);
    context.diagnostic(lines.join("\n"));
  } finally { await surface.close(); }
}
test(geometryWritesTheSecondRenderMeasurements);

async function renderDeadlineContinuesWithTheNextView() {
  assert.equal(LIMITS.renderMs, 300000);
  const { result, lines } = await execute("stuck", { views: [
    { name: "stuck", path: "/stuck.html", modes: ["default"] },
    { name: "following", path: "/clean.html", modes: ["default"] },
  ] }, { jobs: 1, renderMs: 3000 });
  assert.equal(result.passed, false);
  assert.equal(result.renders.length, 44);
  const stuck = result.renders.filter((render) => render.view === "stuck");
  assert.equal(stuck.length, 22);
  for (const render of stuck) {
    assert.equal(render.rendered, false);
    assert.equal(render.screenshot, null);
    const deadlines = render.findings.filter((finding) => finding.values.source === "deadline");
    assert.equal(deadlines.length, 1, JSON.stringify(render.findings));
    assert.equal(deadlines[0].kind, "load");
    assert.equal(deadlines[0].values.milliseconds, 3000);
    assert.ok(["navigation", "settle", "measurement", "contrast", "keyboard", "screenshot"].includes(deadlines[0].values.step));
  }
  const following = result.renders.filter((render) => render.view === "following");
  assert.equal(following.length, 22);
  assert.ok(following.every((render) => render.rendered && render.findings.length === 0), JSON.stringify(following));
  assert.equal(following[0].screenshot, "00023.png");
  assert.equal(result.findings.filter((finding) => finding.values.source === "deadline").length, 22);
  assert.ok(stuck.every((render) => render.retried));
  const followingRetries = following.filter((render) => render.retried).length;
  assert.equal(result.retriedCount, stuck.length + followingRetries);
  assert.equal(lines[1], `following: 22 renders, 0 did not render, 0 showed nothing, 0 findings, ${followingRetries} retried`);
}
test(renderDeadlineContinuesWithTheNextView);

async function parallelRendersPreserveResultsAndKeyboardFindings() {
  const options = { views: [
    { name: "clean", path: "/clean.html" },
    { name: "focus", path: "/focus.html" },
    { name: "modal", path: "/modal-focus.html" },
  ] };
  const sequential = await execute("parallel", options, { jobs: 1 });
  const parallel = await execute("parallel", options, { jobs: 4 });
  assert.equal(sequential.result.renders.length, 102);
  assert.ok(sequential.result.renders.every((render) => render.rendered));
  assert.ok(sequential.result.findings.length > 0);
  assert.ok(sequential.result.findings.every((finding) => finding.kind === "focus" && finding.mode === "keyboard"));
  assert.deepEqual(parallel.result.renders, sequential.result.renders);
  assert.deepEqual(parallel.result.findings, sequential.result.findings);
  assert.deepEqual(parallel.result.views, sequential.result.views);
  assert.deepEqual(parallel.lines, sequential.lines);
  assert.deepEqual(sequential.result.renders.map((render) => render.screenshot), Array.from({ length: 102 }, (_, index) => `${String(index + 1).padStart(5, "0")}.png`));
  for (const render of sequential.result.renders.filter((entry) => entry.mode === "keyboard")) {
    assert.ok(render.focused.length > 0);
  }
}
test(parallelRendersPreserveResultsAndKeyboardFindings);

async function modesRestrictTheMatrixAndStatesInheritThem() {
  const { result, lines } = await execute("states", { views: [{
    name: "states", path: "/states.html", modes: ["default"],
    states: [{ name: "waiting", steps: [{ action: "wait", text: "Waiting" }] }],
  }] });
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.equal(result.renders.length, 44);
  for (const state of ["default", "waiting"]) {
    const renders = result.renders.filter((render) => render.state === state);
    assert.equal(renders.length, 22);
    assert.ok(renders.every((render) => render.mode === "default" && render.rendered));
    assert.deepEqual(renders.map(({ size, scheme, mode }) => ({ ...size, scheme, mode })), renderMatrix(["default"]));
  }
  assert.deepEqual(result.views, [{ name: "states", modes: ["default"], answers: 0, states: [{ name: "waiting", modes: ["default"], answers: 0 }] }]);
  assert.equal(result.reducedModeCount, 2);
  assert.equal(lines.at(-1), "Total: 44 renders, 0 showed nothing, 0 findings, 0 cancelled, pass, 2 views and states with fewer than all modes, 0 retried");
  const surface = await surfaceFor("states", { views: [{
    name: "states", path: "/states.html", modes: ["default"], states: [
      { name: "all", modes: [...MODES].reverse(), steps: [{ action: "wait", text: "Waiting" }] },
      { name: "keyboard", modes: ["keyboard", "default"], steps: [{ action: "wait", text: "Waiting" }] },
    ],
  }, { name: "all", path: "/clean.html" }] });
  const parsed = await readSurface(surface);
  assert.deepEqual(parsed.views[0].states[0].modes, MODES);
  assert.deepEqual(parsed.views[0].states[1].modes, ["default", "keyboard"]);
  assert.deepEqual(parsed.views[1].modes, MODES);
}
test(modesRestrictTheMatrixAndStatesInheritThem);

async function invalidModesNameTheirView() {
  for (const modes of [[], ["keyboard"], ["default", "default"], ["default", "unknown"], "default", null]) {
    for (const view of [
      { name: "restricted", path: "/clean.html", modes },
      { name: "restricted", path: "/clean.html", states: [{ name: "waiting", modes, steps: [{ action: "wait", text: "Surface" }] }] },
    ]) {
      const surface = await surfaceFor("clean", { views: [view] });
      await assert.rejects(readSurface(surface), /View restricted.*modes/);
    }
  }
}
test(invalidModesNameTheirView);

async function commandValidatesJobsAndKeepsTheDeadlineInternal() {
  for (const jobs of ["0", "-1", "1.5", "no", "Infinity", "9007199254740992", ""]) {
    const result = await runCli(["--list", `--jobs=${jobs}`]);
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /jobs must be a positive whole number/);
  }
  for (const jobs of ["1", "4"]) {
    const result = await runCli(["--list", "--jobs", jobs]);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.stdout.trim().split("\n"), DEVICES.map(({ width, height }) => `${width} x ${height}`));
  }
  const result = await runCli(["--list", "--renderMs", "100"]);
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /Unknown option/);
  for (const options of [
    { limits: { renderMs: 100 } },
    { renderMs: 100 },
    { views: [{ name: "deadline", path: "/clean.html", renderMs: 100 }] },
    { views: [{ name: "deadline", path: "/clean.html", states: [{ name: "waiting", renderMs: 100, steps: [{ action: "wait", text: "Surface" }] }] }] },
  ]) {
    await assert.rejects(readSurface(await surfaceFor("clean", options)), /unknown field/);
  }
}
test(commandValidatesJobsAndKeepsTheDeadlineInternal);

async function framesPassAsOneStopAndFollowingControlsKeepTheirFocusChecks() {
  for (const unmarked of [false, true]) {
    const { result } = await execute("frame-traversal", {
      views: [{ name: "frame", path: `/frame-traversal.html${unmarked ? "?unmarked" : ""}` }],
    });
    assertMatrix(result);
    assert.equal(result.passed, !unmarked, JSON.stringify(result.findings));
    assert.equal(result.findings.length, unmarked ? 4 : 0);
    for (const render of result.renders.filter((entry) => entry.mode === "keyboard")) {
      assert.deepEqual(render.focused, ["#before", "#frame", "#after"]);
      assert.equal(render.findings.length, unmarked ? 1 : 0);
      for (const finding of render.findings) {
        assert.equal(finding.kind, "focus");
        assert.equal(finding.selector, "#after");
        assert.equal(finding.values.visibleChange, false);
        assert.equal(finding.values.outside, false);
      }
    }
  }
}
test(framesPassAsOneStopAndFollowingControlsKeepTheirFocusChecks);

async function trappedFrameEndsTraversalWithOneBoundedFinding() {
  const { result } = await execute("frame-trap");
  assertMatrix(result);
  assert.equal(result.passed, false);
  assert.equal(result.findings.length, 4);
  assert.equal(result.retriedCount, 0);
  assert.equal(FRAME_TAB_PRESSES, 32);
  assert.equal(FRAME_TRAVERSAL_MS, 2000);
  for (const render of result.renders.filter((entry) => entry.mode === "keyboard")) {
    assert.deepEqual(render.focused, ["#before", "#frame"]);
    assert.equal(render.findings.length, 1);
    const finding = render.findings[0];
    assert.equal(finding.kind, "focus");
    assert.equal(finding.selector, "#frame");
    assert.equal(finding.values.message, "Keyboard traversal did not leave the frame");
    assert.ok(finding.values.presses > 0 && finding.values.presses <= FRAME_TAB_PRESSES);
    assert.equal(finding.values.maximumPresses, FRAME_TAB_PRESSES);
    assert.equal(finding.values.maximumMilliseconds, FRAME_TRAVERSAL_MS);
  }
}
test(trappedFrameEndsTraversalWithOneBoundedFinding);

async function frameFreeTraversalKeepsEveryTabPress() {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    await context.addInitScript(observePage);
    const page = await context.newPage();
    await page.goto(`${files.address}/frame-traversal.html?without-frame`);
    const keyboard = await keyboardFindings(page);
    assert.deepEqual(keyboard, { findings: [], visited: ["#before", "#after"] });
    assert.equal(await page.evaluate(() => Number(document.body.dataset.tabs)), 4);
  } finally { await browser.close(); }
}
test(frameFreeTraversalKeepsEveryTabPress);

const embeddedMessage = { script: "/embedded/", message: "Embedded script notice" };

async function declaredEmbeddedMessagesStayVisibleWithTheirCounts() {
  const { result, lines } = await execute("embedded-messages", {
    embeddedMessages: [embeddedMessage, { script: "/unused/", message: "Unused notice" }],
    views: [{ name: "embedded", path: "/embedded-messages.html", modes: ["default"] }],
  });
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.equal(result.renders.length, 22);
  assert.deepEqual(result.findings, []);
  for (const render of result.renders) {
    assert.equal(render.rendered, true);
    assert.deepEqual(render.embeddedMessages, [{ ...embeddedMessage, count: 2 }]);
  }
  assert.equal(lines[0], "embedded: 22 renders, 0 did not render, 0 showed nothing, 0 findings, 0 retried, 44 declared messages");
}
test(declaredEmbeddedMessagesStayVisibleWithTheirCounts);

async function undeclaredLocationsTextsAndUncaughtErrorsKeepLoadFindings() {
  for (const [variant, source, message, path] of [
    ["outside", "console", embeddedMessage.message, "/outside/messages.js"],
    ["different", "console", "Another embedded notice", "/embedded/messages.js"],
    ["uncaught", "pageerror", embeddedMessage.message, null],
    ["rejection", "unhandledrejection", embeddedMessage.message, null],
  ]) {
    const { result } = await execute("embedded-messages", {
      embeddedMessages: [embeddedMessage],
      views: [{ name: variant, path: `/embedded-messages.html?${variant}`, modes: ["default"] }],
    });
    assert.equal(result.passed, false);
    assert.equal(result.renders.length, 22);
    for (const render of result.renders) {
      assert.equal(render.rendered, true);
      const sources = variant === "rejection" ? ["pageerror", "unhandledrejection"] : [source];
      assert.equal(render.findings.length, sources.length, JSON.stringify(render.findings));
      assert.deepEqual(render.findings.map((finding) => finding.values.source), sources);
      for (const finding of render.findings) {
        assert.equal(finding.kind, "load");
        assert.ok(finding.values.message.includes(message));
        if (path) assert.equal(new URL(finding.values.location.url).pathname, path);
      }
      assert.deepEqual(render.embeddedMessages, [{ ...embeddedMessage, count: 2 }]);
    }
  }
}
test(undeclaredLocationsTextsAndUncaughtErrorsKeepLoadFindings);

async function matchingTextAndPathAtAnotherOriginKeepTheirFinding() {
  await writeFile(join(root, "external-message.js"), `console.error(${JSON.stringify(embeddedMessage.message)});`);
  const target = `${externalAddress}/embedded/messages.js`;
  const outsideRequests = externalRequests;
  const { result } = await execute("embedded-messages", {
    embeddedMessages: [embeddedMessage],
    answers: [{ method: "GET", pattern: target, file: "external-message.js", headers: { "content-type": "text/javascript" } }],
    views: [{ name: "external", path: `/embedded-messages.html?external=${encodeURIComponent(target)}`, modes: ["default"] }],
  });
  assert.equal(result.passed, false);
  assert.equal(result.renders.length, 22);
  assert.equal(externalRequests, outsideRequests);
  for (const render of result.renders) {
    assert.equal(render.findings.length, 1, JSON.stringify(render.findings));
    assert.equal(render.findings[0].kind, "load");
    assert.equal(render.findings[0].values.source, "console");
    assert.equal(render.findings[0].values.message, embeddedMessage.message);
    assert.equal(render.findings[0].values.location.url, target);
    assert.deepEqual(render.embeddedMessages, [{ ...embeddedMessage, count: 2 }]);
  }
}
test(matchingTextAndPathAtAnotherOriginKeepTheirFinding);

async function unmatchedEmbeddedMessagesAreOptional() {
  const { result, lines } = await execute("clean", {
    embeddedMessages: [embeddedMessage], views: [{ name: "clean", path: "/clean.html", modes: ["default"] }],
  });
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.equal(result.renders.length, 22);
  assert.ok(result.renders.every((render) => render.embeddedMessages.length === 0));
  assert.equal(lines[0], "clean: 22 renders, 0 did not render, 0 showed nothing, 0 findings, 0 retried");
}
test(unmatchedEmbeddedMessagesAreOptional);

async function embeddedMessageEntriesRequireDirectoryPathsAndExactText() {
  for (const value of [null, false, {}, "messages"]) {
    await assert.rejects(readSurface(await surfaceFor("clean", { embeddedMessages: value })), /surface\.embeddedMessages must be an array/);
  }
  for (const entry of [
    null, false, [], "message", {}, { message: embeddedMessage.message }, { script: "/embedded/" },
    ...["/messages.js", "/embedded", "/", "embedded/messages.js", "//embedded/messages.js", "/embedded/../messages.js", "/embedded/?query", "/embedded/#hash", "/embedded/\\messages.js"].map((script) => ({ ...embeddedMessage, script })),
    ...[null, false, 1, {}, [], "", "  "].map((message) => ({ ...embeddedMessage, message })),
    { ...embeddedMessage, unknown: true },
  ]) {
    await assert.rejects(readSurface(await surfaceFor("clean", { embeddedMessages: [embeddedMessage, entry] })), /surface\.embeddedMessages\[1\]/);
  }
  for (const script of ["/embedded/", "/embedded/messages.js", "/vendor/charts/bundle"]) {
    const entries = [{ ...embeddedMessage, script }];
    assert.deepEqual((await readSurface(await surfaceFor("clean", { embeddedMessages: entries }))).embeddedMessages, entries);
  }
  assert.deepEqual((await readSurface(await surfaceFor("clean", { embeddedMessages: [] }))).embeddedMessages, []);
}
test(embeddedMessageEntriesRequireDirectoryPathsAndExactText);

async function deviceSurface(options = {}) {
  const directory = await mkdtemp(join(root, "view-devices-"));
  const filename = join(directory, "surface.json");
  const value = {
    name: "View devices", directory: fixtures, address: "http://localhost:0", readyPath: "/clean.html",
    views: [{ name: "home", path: "/clean.html" }], answers: [], typeScale: [16, 24], ...options,
  };
  await writeFile(filename, JSON.stringify(value));
  return { directory, filename, value };
}

async function renderDeviceSurface(surface, options = {}) {
  const out = join(surface.directory, `renders-${++sequence}`);
  const result = await checkSurface({ surface: surface.filename, out, ...options }, () => {});
  if (!options.writeGeometry) assert.deepEqual(JSON.parse(await readFile(join(out, "result.json"), "utf8")), result);
  return { result, out };
}

function plannedContext(render) {
  return { view: render.view.name, state: render.state.name, size: render.size, scheme: render.scheme, mode: render.mode, ...(render.device === undefined ? {} : { device: render.device }) };
}

async function viewWithWidthsIsRenderedAtExactlyThoseDevices() {
  for (const [selectedWidths, count, modeWidths] of [
    [[390, 1440], 16, [390, 1440]], [[1024, 768], 10, [768]], [[844], 8, [844]],
  ]) {
    const surface = await deviceSurface({ views: [{ name: "home", path: "/clean.html", widths: selectedWidths }] });
    for (const read of [readSurface, readConfiguredSurface]) {
      const parsed = await read(surface.filename);
      const plan = planRenders(parsed);
      assert.equal(plan.length, count);
      const expected = DEVICES.filter((size) => selectedWidths.includes(size.width)).flatMap((size) =>
        ["light", "dark"].flatMap((scheme) => MODES.filter((mode) => mode === "default" || modeWidths.includes(size.width)).map((mode) => ({ view: "home", state: "default", size, scheme, mode }))),
      );
      assert.deepEqual(plan.map(plannedContext), expected);
      if (selectedWidths.includes(390)) {
        assert.equal(plan.filter((render) => render.size.width === 390).length, 8);
        assert.equal(plan.filter((render) => render.size.width === 1440).length, 8);
      }
      if (selectedWidths[0] === 844) assert.ok(plan.every((render) => render.size.width === 844 && render.size.height === 390));
    }
  }
  const surface = await deviceSurface({ views: [{ name: "home", path: "/clean.html", widths: [360, 390], modes: ["default"] }] });
  const { result } = await renderDeviceSurface(surface);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.equal(result.renders.length, 4);
  assert.ok(result.renders.every((render) => render.rendered));
  assert.deepEqual(result.renders.map(({ size, scheme, mode }) => ({ ...size, scheme, mode })), renderMatrix(["default"]).filter((entry) => [360, 390].includes(entry.width)));
  assert.deepEqual(result.views[0].widths, [360, 390]);
  assert.ok(!("extraDevices" in result));
  const states = await deviceSurface({ views: [{ name: "home", path: "/clean.html", widths: [768, 1024], states: [
    { name: "ready", steps: [{ action: "wait", text: "Surface" }], modes: ["default", "double-text"] },
  ] }] });
  const plan = planRenders(await readSurface(states.filename));
  assert.equal(plan.filter((render) => render.state.name === "default").length, 10);
  assert.equal(plan.filter((render) => render.state.name === "ready").length, 6);
  assert.ok(plan.every((render) => [768, 1024].includes(render.size.width)));
}
test(viewWithWidthsIsRenderedAtExactlyThoseDevices);

async function viewWithoutWidthsIsRenderedAtEveryDeviceAsBefore() {
  const surface = await deviceSurface();
  const parsed = await readSurface(surface.filename);
  assert.deepEqual(planRenders(parsed).map(({ size, scheme, mode }) => ({ ...size, scheme, mode })), renderMatrix());
  assert.equal(planRenders(parsed).length, 34);
  surface.value.views[0].modes = ["default"];
  await writeFile(surface.filename, JSON.stringify(surface.value));
  const { result } = await renderDeviceSurface(surface);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.equal(result.renders.length, 22);
  assert.ok(result.renders.every((render) => render.rendered));
  assert.deepEqual(result.renders.map(({ size, scheme, mode }) => ({ ...size, scheme, mode })), renderMatrix(["default"]));
  assert.deepEqual(Object.keys(result).sort(), ["surface", "buildMs", "readyMs", "outputs", "devices", "limits", "views", "reducedModeCount", "retriedCount", "renders", "findings", "passed"].sort());
  assert.deepEqual(Object.keys(result.views[0]).sort(), ["name", "modes", "answers", "states"].sort());
  for (const render of result.renders) {
    assert.deepEqual(Object.keys(render).sort(), ["view", "state", "size", "scheme", "mode", "rendered", "hasContent", "cancelled", "retried", "firstDeadlineStep", "firstLoadFailure", "embeddedMessages", "screenshot", "findings"].sort());
  }
}
test(viewWithoutWidthsIsRenderedAtEveryDeviceAsBefore);

async function sameDeviceRefusal(filename, pattern, exact) {
  const messages = [];
  for (const read of [readSurface, readConfiguredSurface]) {
    await assert.rejects(read(filename), (error) => {
      assert.match(error.message, pattern);
      if (exact) assert.equal(error.message, exact);
      messages.push(error.message);
      return true;
    });
  }
  assert.equal(messages[0], messages[1]);
}

async function unknownWidthOfAViewIsRefusedWithTheViewAndTheValue() {
  for (const selectedWidths of [[390, 1000], "390", null, {}, [390, 390], [390, 390.5], ["390"], []]) {
    const surface = await deviceSurface({ views: [{ name: "narrow", path: "/clean.html", widths: selectedWidths }] });
    await sameDeviceRefusal(surface.filename, /View narrow widths/, Array.isArray(selectedWidths) && selectedWidths.includes(1000) ? "View narrow widths: 1000 is not a width of the device table" : undefined);
  }
  const surface = await deviceSurface({ directory: root, build: "node -e \"require('fs').writeFileSync('unexpected-width-build', 'built')\"", views: [{ name: "narrow", path: "/clean.html", widths: [390, 1000] }] });
  await assert.rejects(checkSurface({ surface: surface.filename, out: join(surface.directory, "renders") }), /View narrow widths: 1000 is not a width of the device table/);
  await assert.rejects(readFile(join(root, "unexpected-width-build")), { code: "ENOENT" });
}
test(unknownWidthOfAViewIsRefusedWithTheViewAndTheValue);

async function geometryOfAViewFollowsItsWidths() {
  const surface = await deviceSurface({ geometry: { file: "geometry.json" }, views: [
    { name: "narrow", path: "/geometry.html", widths: [390, 430], modes: ["default"], parts: [{ name: "part", selector: "#part" }] },
    { name: "wide", path: "/geometry.html", modes: ["default"], parts: [{ name: "other", selector: "#other" }] },
  ] });
  const written = await renderDeviceSurface(surface, { writeGeometry: true });
  assert.equal(written.result.passed, true, JSON.stringify(written.result.findings));
  const parsed = await readSurface(surface.filename);
  const before = await readGeometry(parsed.geometry.file);
  assert.deepEqual(before.entries.filter((entry) => entry.view === "narrow").map((entry) => entry.width), [390]);
  const wideEntries = before.entries.filter((entry) => entry.view === "wide");
  assert.deepEqual(wideEntries.map((entry) => entry.width), GEOMETRY_WIDTHS);
  const narrowEntry = before.entries.find((entry) => entry.view === "narrow");
  before.entries.push({ ...narrowEntry, width: 1280, selector: "#absent", values: { ...narrowEntry.values, left: 1000 } });
  await writeFile(parsed.geometry.file, JSON.stringify(before));
  const stored = await readGeometry(parsed.geometry.file);
  const plan = planRenders(parsed, "narrow", stored);
  assert.equal(plan.length, 4);
  assert.ok(plan.every((render) => [390, 430].includes(render.size.width)));
  assert.deepEqual(plan.filter((render) => render.geometry).map((render) => render.size.width), [390]);
  const checked = await renderDeviceSurface(surface, { view: "narrow" });
  assert.equal(checked.result.passed, true, JSON.stringify(checked.result.findings));
  assert.deepEqual(checked.result.findings, []);
  assert.deepEqual(await readGeometry(parsed.geometry.file), stored);
  const replaced = await renderDeviceSurface(surface, { writeGeometry: true, view: "narrow" });
  assert.equal(replaced.result.passed, true, JSON.stringify(replaced.result.findings));
  const after = await readGeometry(parsed.geometry.file);
  assert.deepEqual(after.entries.filter((entry) => entry.view === "narrow").map((entry) => entry.width), [390]);
  assert.deepEqual(after.entries.filter((entry) => entry.view === "wide"), wideEntries);
  surface.value.views[0].widths = [430];
  await writeFile(surface.filename, JSON.stringify(surface.value));
  await assert.rejects(checkSurface({ surface: surface.filename, writeGeometry: true, view: "narrow" }), /selected view with parts at a geometry width in its widths/);
  assert.deepEqual(await readGeometry(parsed.geometry.file), after);
}
test(geometryOfAViewFollowsItsWidths);

async function listShowsTheSizesAndTheRenderCountOfEachView() {
  const plain = await runCli(["--list"]);
  assert.equal(plain.code, 0, plain.stderr);
  assert.deepEqual(plain.stdout.trim().split("\n"), DEVICES.map(({ width, height }) => `${width} x ${height}`));
  const surface = await deviceSurface({
    directory: root, build: "node -e \"require('fs').writeFileSync('unexpected-list-build', 'built')\"",
    geometry: { file: "geometry.json", widths: [390] },
    devices: [{ name: "short-window", width: 1280, height: 640 }],
    views: [
      { name: "narrow", path: "/clean.html", widths: [390, 360], extraDevices: ["short-window"] },
      { name: "wide", path: "/clean.html", widths: [1440], modes: ["default"], parts: [{ name: "part", selector: "#part" }] },
    ],
  });
  await writeFile(join(surface.directory, "geometry.json"), JSON.stringify({ version: 1, entries: [] }));
  const parsed = await readSurface(surface.filename);
  const geometry = await readGeometry(parsed.geometry.file);
  const counts = parsed.views.map((view) => planRenders(parsed, view.name, geometry).length);
  assert.deepEqual(counts, [12, 2]);
  const expected = [`narrow: 360 x 900, 390 x 900, short-window (1280 x 640); ${counts[0]} renders`, `wide: 1440 x 900; ${counts[1]} renders`];
  const listed = await runCli(["--list", "--surface", surface.filename]);
  assert.equal(listed.code, 0, listed.stderr);
  assert.deepEqual(listed.stdout.trim().split("\n"), [...expected, `Total: ${counts[0] + counts[1]} renders`]);
  const selected = await runCli(["--list", "--surface", surface.filename, "--view", "narrow"]);
  assert.equal(selected.code, 0, selected.stderr);
  assert.deepEqual(selected.stdout.trim().split("\n"), [expected[0], `Total: ${counts[0]} renders`]);
  const unknown = await runCli(["--list", "--surface", surface.filename, "--view", "absent"]);
  assert.notEqual(unknown.code, 0);
  assert.match(unknown.stderr, /Unknown view: absent/);
  await assert.rejects(readFile(join(root, "unexpected-list-build")), { code: "ENOENT" });
  assert.deepEqual((await readdir(surface.directory)).sort(), ["geometry.json", "surface.json"]);
  await rm(parsed.geometry.file);
  const missingGeometry = await runCli(["--list", "--surface", surface.filename]);
  assert.notEqual(missingGeometry.code, 0);
  assert.match(missingGeometry.stderr, /geometry.json/);
}
test(listShowsTheSizesAndTheRenderCountOfEachView);

async function furtherDeviceIsRenderedOnlyByTheViewsThatNameIt() {
  const surface = await deviceSurface({ devices: [{ name: "short-window", width: 1280, height: 640 }], views: [
    { name: "short", path: "/short-window.html", widths: [], extraDevices: ["short-window"], ready: [{ action: "wait", text: "Short window is ready" }] },
  ] });
  const { result, out } = await renderDeviceSurface(surface);
  assert.equal(result.passed, true, JSON.stringify(result.findings));
  assert.equal(result.renders.length, 2);
  assert.deepEqual(result.renders.map((render) => render.scheme), ["light", "dark"]);
  assert.deepEqual(result.devices, DEVICES);
  assert.deepEqual(result.extraDevices, [{ name: "short-window", width: 1280, height: 640, textScale: 1 }]);
  assert.deepEqual(result.views[0].widths, []);
  assert.deepEqual(result.views[0].extraDevices, ["short-window"]);
  for (const render of result.renders) {
    assert.equal(render.rendered, true);
    assert.equal(render.device, "short-window");
    assert.equal(render.mode, "default");
    assert.deepEqual(render.size, { width: 1280, height: 640 });
    assert.equal(PNG.sync.read(await readFile(join(out, render.screenshot))).width, 1280);
    assert.ok(!("geometry" in render));
  }
  const planned = await deviceSurface({ devices: surface.value.devices, views: [
    { name: "with", path: "/clean.html", extraDevices: ["short-window"], states: [{ name: "ready", steps: [{ action: "wait", text: "Surface" }] }] },
    { name: "without", path: "/clean.html" },
  ] });
  const parsed = await readSurface(planned.filename);
  const plan = planRenders(parsed);
  assert.equal(planRenders(parsed, "without").length, 34);
  assert.ok(planRenders(parsed, "without").every((render) => render.device === undefined));
  for (const state of ["default", "ready"]) {
    const entries = plan.filter((render) => render.view.name === "with" && render.state.name === state);
    assert.equal(entries.length, 36);
    assert.deepEqual(entries.slice(0, 34).map(({ size, scheme, mode }) => ({ ...size, scheme, mode })), renderMatrix());
    assert.deepEqual(entries.slice(34).map((render) => [render.device, render.scheme]), [["short-window", "light"], ["short-window", "dark"]]);
  }
  const invalid = await deviceSurface({ views: [{ name: "unknown", path: "/clean.html", extraDevices: ["missing-device"] }] });
  await sameDeviceRefusal(invalid.filename, /View unknown extraDevices: missing-device is not a declared device/);
  const unused = await deviceSurface({ devices: surface.value.devices });
  for (const read of [readSurface, readConfiguredSurface]) assert.equal(planRenders(await read(unused.filename)).length, 34);
}
test(furtherDeviceIsRenderedOnlyByTheViewsThatNameIt);

async function furtherDeviceCarriesItsTextScaleAndItsPointer(context) {
  const devices = [
    { name: "large-text", width: 1280, height: 900, textScale: 2 },
    { name: "landscape-touch", width: 844, height: 390, pointer: "coarse" },
    { name: "phone-mouse", width: 390, height: 844, pointer: "fine" },
  ];
  const surface = await deviceSurface({ devices, views: [
    { name: "text", path: "/double-text.html", widths: [390], modes: ["default", "double-text"], extraDevices: ["large-text"], states: [
      { name: "small", modes: ["default"], steps: [{ action: "wait", text: "Text fits" }] },
    ] },
    { name: "no-text", path: "/double-text.html", widths: [], modes: ["default"], extraDevices: ["large-text"] },
  ] });
  const parsed = await readSurface(surface.filename);
  const extra = planRenders(parsed, "text").filter((render) => render.device);
  assert.equal(extra.length, 2);
  assert.ok(extra.every((render) => render.mode === "double-text" && render.state.name === "default"));
  assert.equal(planRenders(parsed, "no-text").length, 0);
  const text = await renderDeviceSurface(surface, { view: "text" });
  assert.ok(text.result.renders.every((render) => render.rendered));
  for (const render of text.result.renders.filter((render) => render.state === "default")) {
    assert.equal(render.findings.some((finding) => finding.kind === "cut"), render.mode === "double-text", JSON.stringify(render));
    for (const finding of render.findings) {
      if (render.device) assert.equal(finding.device, "large-text");
      else assert.ok(!("device" in finding));
    }
  }
  assert.equal(text.result.renders.filter((render) => render.device === "large-text").length, 2);
  assert.ok(text.result.findings.filter((finding) => finding.device).every((finding) => finding.device === "large-text"));
  const touchSurface = await deviceSurface({ devices, views: [{ name: "touch", path: "/touch.html", widths: [390, 844], modes: ["default"], extraDevices: ["landscape-touch", "phone-mouse"] }] });
  const touch = await renderDeviceSurface(touchSurface);
  assert.equal(touch.result.renders.length, 8);
  for (const render of touch.result.renders) {
    assert.equal(render.rendered, true);
    const expectedTouch = render.device ? render.device === "landscape-touch" : render.size.width === 390;
    assert.equal(render.findings.some((finding) => finding.kind === "touch"), expectedTouch, JSON.stringify(render));
    for (const finding of render.findings) {
      if (render.device) assert.equal(finding.device, render.device);
      else assert.ok(!("device" in finding));
    }
  }
  const pointers = await deviceSurface({ devices, views: [
    { name: "coarse", path: "/pointer.html", widths: [], modes: ["default"], extraDevices: ["landscape-touch"], ready: [{ action: "wait", text: "Pointer coarse; touch true" }] },
    { name: "fine", path: "/pointer.html", widths: [], modes: ["default"], extraDevices: ["phone-mouse"], ready: [{ action: "wait", text: "Pointer fine; touch false" }] },
  ] });
  const pointerResult = await renderDeviceSurface(pointers);
  assert.equal(pointerResult.result.passed, true, JSON.stringify(pointerResult.result.findings));
  assert.equal(pointerResult.result.renders.length, 4);
  assert.ok(pointerResult.result.renders.every((render) => render.rendered));
  context.diagnostic("The coarse device reports (pointer: coarse) true and touch true; the fine device reports false and touch false.");
  const geometrySurface = await deviceSurface({ devices, geometry: { file: "geometry.json", widths: [1280] }, views: [{ name: "parts", path: "/geometry.html", widths: [], extraDevices: ["large-text"], parts: [{ name: "part", selector: "#part" }] }] });
  const geometryParsed = await readSurface(geometrySurface.filename);
  assert.ok(planRenders(geometryParsed, undefined, { version: 1, entries: [] }).every((render) => render.device === "large-text" && render.geometry === undefined));
  assert.throws(() => planRenders(geometryParsed, undefined, null, true), /selected view with parts at a geometry width in its widths/);
}
test(furtherDeviceCarriesItsTextScaleAndItsPointer);

async function surfaceFilesOfTheRepositoryPlanTheSameRendersAsBefore() {
  const directory = join(REPOSITORY, "tools/ui-check/surfaces");
  const filenames = (await readdir(directory, { withFileTypes: true })).filter((entry) => entry.isFile() && entry.name.endsWith(".json")).map((entry) => entry.name).sort();
  assert.ok(filenames.length > 0);
  for (const filename of filenames) {
    const path = join(directory, filename);
    let surface;
    let geometry;
    try {
      surface = await readSurface(path);
      geometry = surface.geometry ? await readGeometry(surface.geometry.file) : null;
    } catch (error) {
      assert.fail(`${filename}: ${error.message}`);
    }
    assert.ok(!("devices" in surface), filename);
    const expected = surface.views.flatMap((view) => {
      assert.ok(!("widths" in view) && !("extraDevices" in view), `${filename}: ${view.name}`);
      const stored = geometry?.entries.filter((entry) => entry.view === view.name) ?? [];
      const configurations = surface.geometry && (view.parts?.length || stored.length)
        ? surface.geometry.widths.map((width) => ({ width, height: 900, scheme: "dark", mode: "default" })) : [];
      return [{ name: "default", modes: view.modes }, ...(view.states ?? [])].flatMap((state, index) => {
        const matrix = renderMatrix(state.modes);
        if (index === 0) {
          for (const configuration of configurations) {
            if (!matrix.some((entry) => entry.width === configuration.width && entry.height === configuration.height && entry.scheme === configuration.scheme && entry.mode === configuration.mode)) matrix.push(configuration);
          }
        }
        return matrix.map(({ width, height, scheme, mode }) => ({ view: view.name, state: state.name, size: { width, height }, scheme, mode }));
      });
    });
    assert.deepEqual(planRenders(surface, undefined, geometry).map(plannedContext), expected, filename);
  }
}
test(surfaceFilesOfTheRepositoryPlanTheSameRendersAsBefore);

async function malformedDeviceFieldsAreRefusedWithTheirNames() {
  const valid = { name: "short-window", width: 1280, height: 640 };
  const invalid = [
    [[{ width: 1280, height: 640 }], /Device \[0\] name/],
    [[valid, valid], /Device short-window name must be unique/],
    [[{ ...valid, name: "Capital" }], /Device Capital name/],
    [[{ ...valid, width: 100 }], /Device short-window width/],
    [[{ ...valid, height: 5000 }], /Device short-window height/],
    [[{ ...valid, textScale: 3 }], /Device short-window textScale/],
    [[{ ...valid, pointer: "mouse" }], /Device short-window pointer/],
    [[{ ...valid, unknown: true }], /Device short-window: unknown field unknown/],
    [[], /surface.devices/], [null, /surface.devices/], [{}, /surface.devices/],
    [Array.from({ length: 17 }, (_, index) => ({ ...valid, name: `device-${index}` })), /surface.devices/],
  ];
  for (const field of ["width", "height"]) {
    for (const value of [null, "390", 390.5, false]) invalid.push([[{ ...valid, [field]: value }], new RegExp(`Device short-window ${field}`)]);
  }
  for (const name of ["1name", "a_b", "a".repeat(41), "", null]) invalid.push([[{ ...valid, name }], /Device .* name/]);
  for (const [devices, message] of invalid) {
    await sameDeviceRefusal((await deviceSurface({ devices })).filename, message);
  }
  for (const extraDevices of [[], null, "short-window", ["short-window", "short-window"], [1]]) {
    const surface = await deviceSurface({ devices: [valid], views: [{ name: "narrow", path: "/clean.html", extraDevices }] });
    await sameDeviceRefusal(surface.filename, /View narrow extraDevices/);
  }
  const surface = await deviceSurface({ devices: [
    { name: "a", width: 240, height: 240, textScale: 1, pointer: "fine" },
    { name: "z".repeat(40), width: 3840, height: 2400, textScale: 2, pointer: "coarse" },
  ], views: [{ name: "narrow", path: "/clean.html", widths: [], extraDevices: ["a"] }] });
  for (const read of [readSurface, readConfiguredSurface]) {
    const parsed = await read(surface.filename);
    assert.equal(parsed.devices.length, 2);
    assert.equal(planRenders(parsed).length, 2);
  }
}
test(malformedDeviceFieldsAreRefusedWithTheirNames);
