// These functions run in the page, including before its scripts execute.
export function observePage() {
  const selector = (element) => {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return "document";
    if (element.id) return `#${CSS.escape(element.id)}`;
    const parts = [];
    while (element && element.nodeType === Node.ELEMENT_NODE) {
      const name = element.localName;
      const siblings = element.parentElement ? [...element.parentElement.children].filter((child) => child.localName === name) : [element];
      parts.unshift(`${name}:nth-of-type(${siblings.indexOf(element) + 1})`);
      const root = element.getRootNode();
      if (!element.parentElement && root.host) {
        parts.unshift(`${selector(root.host)} >>>`);
        break;
      }
      element = element.parentElement;
    }
    return parts.join(" > ").replace(" >>> > ", " >>> ");
  };
  const elements = (root = document) => [...root.querySelectorAll("*")].flatMap((element) => [element, ...(element.shadowRoot ? elements(element.shadowRoot) : [])]);
  const parentElement = (element) => element.parentElement ?? element.getRootNode().host;
  const clippedToNothing = (element) => {
    for (let box = element; box; box = parentElement(box)) {
      const style = getComputedStyle(box);
      const rect = box.getBoundingClientRect();
      if (rect.width <= 1 && rect.height <= 1 && ["hidden", "clip"].includes(style.overflowX) && ["hidden", "clip"].includes(style.overflowY)) return true;
      const length = (value, size) => value.endsWith("%") ? parseFloat(value) * size / 100 : parseFloat(value);
      const clip = style.clip.match(/^rect\((.*)\)$/);
      if (clip && ["absolute", "fixed"].includes(style.position)) {
        const edges = clip[1].split(/[,\s]+/).filter(Boolean);
        const [top, right, bottom, left] = edges.map((edge, index) => edge === "auto" ? [0, rect.width, rect.height, 0][index] : parseFloat(edge));
        if (right <= left || bottom <= top) return true;
      }
      const inset = style.clipPath.match(/^inset\(([^)]*)\)/);
      if (inset) {
        const edges = inset[1].split(/\s+round\s+/)[0].trim().split(/\s+/);
        const [top, right = top, bottom = top, left = right] = edges;
        if (length(top, rect.height) + length(bottom, rect.height) >= rect.height || length(left, rect.width) + length(right, rect.width) >= rect.width) return true;
      }
      const radius = style.clipPath.match(/^(circle|ellipse)\(([^)]*)\)/);
      if (radius) {
        const radii = radius[2].split(/\s+at\s+/)[0].trim().split(/\s+/);
        if (radii.some((value) => parseFloat(value) === 0)) return true;
      }
      const polygon = style.clipPath.match(/^polygon\((.*)\)$/);
      if (polygon) {
        const points = polygon[1].replace(/^(nonzero|evenodd),\s*/, "").split(",").map((point) => {
          const [x, y] = point.trim().split(/\s+/);
          return [length(x, rect.width), length(y, rect.height)];
        });
        const first = points[0];
        const second = points.find(([x, y]) => x !== first[0] || y !== first[1]);
        if (points.every((point) => point.every(Number.isFinite)) && (!second || points.every(([x, y]) => (x - first[0]) * (second[1] - first[1]) === (y - first[1]) * (second[0] - first[0])))) return true;
      }
    }
    return false;
  };
  const visible = (element) => {
    const style = getComputedStyle(element);
    return element.getClientRects().length > 0 && element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && style.visibility === "visible" && style.display !== "none" && !clippedToNothing(element);
  };
  const focusControl = (element) => {
    if (clippedToNothing(element)) {
      while (!visible(element) && parentElement(element)) element = parentElement(element);
    }
    return element;
  };
  const measurements = { shifts: [], shiftWindows: [], shiftCount: 0, motions: [], selector, elements, visible, parentElement, focusControl };
  Object.defineProperty(window, "__uiCheck", { value: measurements });
  const recordShifts = (entries) => {
    for (const entry of entries) {
      measurements.shiftCount++;
      if (!entry.hadRecentInput) measurements.shifts.push({ value: entry.value, time: entry.startTime, sources: (entry.sources ?? []).map((source) => selector(source.node)) });
    }
  };
  const observer = new PerformanceObserver((list) => recordShifts(list.getEntries()));
  observer.observe({ type: "layout-shift", buffered: true });
  measurements.drainShifts = () => recordShifts(observer.takeRecords());
  measurements.findingShifts = () => {
    measurements.drainShifts();
    return measurements.shifts.filter((entry) => !measurements.shiftWindows.some(({ start, end }) => entry.time >= start && (end === null || entry.time <= end)));
  };
  const recordMotion = (event) => {
    const style = getComputedStyle(event.target, event.pseudoElement || null);
    const seconds = (value) => value.trim().endsWith("ms") ? parseFloat(value) : parseFloat(value) * 1000;
    const transition = event.type === "transitionrun";
    const names = (transition ? style.transitionProperty : style.animationName).split(",").map((name) => name.trim());
    const durations = (transition ? style.transitionDuration : style.animationDuration).split(",").map(seconds);
    const iterations = transition ? [1] : style.animationIterationCount.split(",").map((value) => value.trim() === "infinite" ? Infinity : Number(value));
    const name = transition ? event.propertyName : event.animationName;
    const index = Math.max(0, names.findIndex((entry) => entry === name || entry === "all"));
    const duration = durations[index % durations.length] * iterations[index % iterations.length];
    measurements.motions.push({ selector: selector(event.target), name, durationMs: Number.isFinite(duration) ? duration : "infinite" });
  };
  document.addEventListener("animationstart", recordMotion, true);
  document.addEventListener("transitionrun", recordMotion, true);
  window.addEventListener("unhandledrejection", (event) => {
    measurements.rejections ??= [];
    measurements.rejections.push(String(event.reason?.stack ?? event.reason));
  });
}

export function beginIntentionalShifts() {
  window.__uiCheck.shiftWindows.push({ start: performance.now(), end: null });
}

export function endIntentionalShifts({ quietFrames, timeoutMs }) {
  const measurements = window.__uiCheck;
  const interval = measurements.shiftWindows.at(-1);
  const layout = () => measurements.elements().map((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return [element, x, y, width, height];
  });
  return new Promise((resolve) => {
    let frame;
    let consecutive = 0;
    let frames = 0;
    let previous = layout();
    let count = measurements.shiftCount;
    const finish = () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      measurements.drainShifts();
      interval.end = performance.now();
      resolve({ ...interval, frames, quietFrames: consecutive });
    };
    const tick = () => {
      measurements.drainShifts();
      const current = layout();
      const unchanged = current.length === previous.length && current.every((box, index) => box.every((value, part) => value === previous[index][part]));
      consecutive = unchanged && measurements.shiftCount === count ? consecutive + 1 : 0;
      previous = current;
      count = measurements.shiftCount;
      frames++;
      if (consecutive >= quietFrames) finish();
      else frame = requestAnimationFrame(tick);
    };
    const timer = setTimeout(finish, timeoutMs);
    frame = requestAnimationFrame(tick);
  });
}

export function doubleText() {
  const { elements } = window.__uiCheck;
  const sizes = elements().map((element) => [element, getComputedStyle(element).fontSize,
    getComputedStyle(element, "::before").fontSize, getComputedStyle(element, "::after").fontSize]);
  const roots = new Set([document]);
  for (const [element, size, before, after] of sizes) {
    element.style.setProperty("font-size", `${parseFloat(size) * 2}px`, "important");
    element.style.setProperty("--ui-check-before-size", `${parseFloat(before) * 2}px`);
    element.style.setProperty("--ui-check-after-size", `${parseFloat(after) * 2}px`);
    roots.add(element.getRootNode());
  }
  for (const root of roots) {
    const stylesheet = document.createElement("style");
    stylesheet.textContent = "*::before{font-size:var(--ui-check-before-size)!important}*::after{font-size:var(--ui-check-after-size)!important}";
    (root === document ? document.head : root).append(stylesheet);
  }
}

export function measureGeometry(elements) {
  if (elements.length !== 1 || !window.__uiCheck.visible(elements[0])) return { matches: elements.length, values: null };
  const element = elements[0];
  const box = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  return {
    matches: 1,
    values: {
      left: box.left, top: box.top, width: box.width, height: box.height,
      fontSize: parseFloat(style.fontSize),
      lineHeight: style.lineHeight === "normal" ? "normal" : parseFloat(style.lineHeight),
    },
  };
}

export function measurePage({ limits, typeScale, doubled, reduced, touch = window.innerWidth <= limits.touchWidth }) {
  const { elements, visible, selector, findingShifts, motions, parentElement } = window.__uiCheck;
  const layers = new Map();
  const layerOf = (element) => {
    if (!element) return null;
    if (!layers.has(element)) {
      const position = getComputedStyle(element).position;
      layers.set(element, ["fixed", "sticky"].includes(position) ? element : layerOf(parentElement(element)));
    }
    return layers.get(element);
  };
  const findings = [];
  const add = (kind, element, values) => findings.push({ kind, selector: typeof element === "string" ? element : selector(element), values });
  const width = window.innerWidth;
  let hasContent = false;
  if (document.documentElement.scrollWidth > width) add("sideways", "html", { width: document.documentElement.scrollWidth, viewport: width });
  const hasText = (element) => [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim()) || (element.matches("input,textarea,select") && (element.value || element.placeholder));
  for (const element of elements()) {
    if (!visible(element)) continue;
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    let left = rect.left;
    let right = rect.right;
    for (let ancestor = parentElement(element); ancestor; ancestor = parentElement(ancestor)) {
      if (!["auto", "scroll"].includes(getComputedStyle(ancestor).overflowX)) continue;
      const box = ancestor.getBoundingClientRect();
      left = Math.max(left, box.left);
      right = Math.min(right, box.right);
    }
    if (right > left && (right - left > width + 0.5 || right > width + 0.5 || left < -0.5)) {
      add("sideways", element, { left, right, width: right - left, viewport: width });
    }
    if (element.textContent.trim() && style.textOverflow !== "ellipsis") {
      const clipsX = ["hidden", "clip"].includes(style.overflowX);
      const clipsY = ["hidden", "clip"].includes(style.overflowY);
      if ((clipsX && element.scrollWidth > element.clientWidth + 1) || (clipsY && element.scrollHeight > element.clientHeight + 1)) {
        add("cut", element, { scrollWidth: element.scrollWidth, boxWidth: element.clientWidth, scrollHeight: element.scrollHeight, boxHeight: element.clientHeight, overflowX: style.overflowX, overflowY: style.overflowY });
      }
    }
    if (hasText(element)) {
      const fontSize = parseFloat(style.fontSize);
      const scaleSize = fontSize / (doubled ? 2 : 1);
      const matches = typeScale.some((step) => typeof step === "number" ? Math.abs(scaleSize - step) < 0.05 : scaleSize >= step.min - 0.05 && scaleSize <= step.max + 0.05);
      if (!matches) add("scale", element, { fontSize, scaleSize, typeScale });
    }
    for (const pseudo of ["::before", "::after"]) {
      const generated = getComputedStyle(element, pseudo);
      if (["none", "normal", '""'].includes(generated.content)) continue;
      const fontSize = parseFloat(generated.fontSize);
      const scaleSize = fontSize / (doubled ? 2 : 1);
      if (!typeScale.some((step) => typeof step === "number" ? Math.abs(scaleSize - step) < 0.05 : scaleSize >= step.min - 0.05 && scaleSize <= step.max + 0.05)) {
        add("scale", `${selector(element)}${pseudo}`, { fontSize, scaleSize, typeScale });
      }
    }
    const interactive = element.matches("button,a[href],input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=switch],[role=slider],[role=tab],[role=menuitem],[onclick],[tabindex]:not([tabindex='-1']),[contenteditable=true]");
    if (hasText(element) || (rect.width > 0 && rect.height > 0 && (interactive || element.matches("img,svg,canvas,video,iframe,object,embed")))) hasContent = true;
    const inlineLink = element.matches("a[href]") && style.display === "inline" && element.parentElement && [...element.parentElement.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
    if (touch && interactive && !element.matches(":disabled,[aria-disabled=true]") && !inlineLink && (rect.width < limits.touch || rect.height < limits.touch)) {
      let areaWidth = rect.width;
      let areaHeight = rect.height;
      if (style.position !== "static" && style.display !== "inline" && Number.isFinite(element.offsetWidth) && Number.isFinite(element.offsetHeight)
        && Math.abs(element.offsetWidth - rect.width) <= 0.5 && Math.abs(element.offsetHeight - rect.height) <= 0.5) {
        const paddingBox = (box, boxStyle) => ({
          left: box.left + parseFloat(boxStyle.borderLeftWidth),
          right: box.right - parseFloat(boxStyle.borderRightWidth),
          top: box.top + parseFloat(boxStyle.borderTopWidth),
          bottom: box.bottom - parseFloat(boxStyle.borderBottomWidth),
        });
        const padding = paddingBox(rect, style);
        const ancestors = [];
        for (let ancestor = parentElement(element); ancestor; ancestor = parentElement(ancestor)) ancestors.push(ancestor);
        const clips = [{ element, box: padding, style }, ...ancestors.map((ancestor) => {
          const ancestorStyle = getComputedStyle(ancestor);
          return { element: ancestor, box: paddingBox(ancestor.getBoundingClientRect(), ancestorStyle), style: ancestorStyle };
        })];
        const layer = layerOf(element);
        const otherBoxes = elements().filter((other) => {
          if (other === element || ancestors.includes(other)
            || !other.matches("button,a[href],input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=switch],[role=slider],[role=tab],[role=menuitem],[onclick],[tabindex]:not([tabindex='-1']),[contenteditable=true]")
            || other.matches(":disabled,[aria-disabled=true]") || !visible(other)) return false;
          for (let ancestor = parentElement(other); ancestor; ancestor = parentElement(ancestor)) {
            if (ancestor === element) return false;
          }
          return true;
        }).map((other) => ({ box: other.getBoundingClientRect(), layer: layerOf(other) }));
        for (const pseudo of ["::before", "::after"]) {
          const part = getComputedStyle(element, pseudo);
          if (["none", "normal"].includes(part.content) || part.display === "none" || part.position !== "absolute" || part.pointerEvents === "none") continue;
          let moveX = 0;
          let moveY = 0;
          if (part.transform !== "none") {
            const match = part.transform.match(/^matrix\(([^)]+)\)$/);
            if (!match) continue;
            const matrix = match[1].split(",").map(Number);
            if (matrix.length !== 6 || !matrix.every(Number.isFinite) || matrix[0] !== 1 || matrix[1] !== 0 || matrix[2] !== 0 || matrix[3] !== 1) continue;
            [moveX, moveY] = matrix.slice(4);
          }
          const box = {
            left: padding.left + parseFloat(part.left) + parseFloat(part.marginLeft) + moveX,
            right: padding.right - parseFloat(part.right) - parseFloat(part.marginRight) + moveX,
            top: padding.top + parseFloat(part.top) + parseFloat(part.marginTop) + moveY,
            bottom: padding.bottom - parseFloat(part.bottom) - parseFloat(part.marginBottom) + moveY,
          };
          if (!Object.values(box).every(Number.isFinite)) continue;
          for (const clip of clips) {
            if (clip.style.overflowX !== "visible") {
              const scrolls = clip.element !== element && clip.style.direction !== "rtl" && ["auto", "scroll"].includes(clip.style.overflowX);
              const left = scrolls ? clip.box.left - clip.element.scrollLeft : clip.box.left;
              const right = scrolls ? left + clip.element.scrollWidth : clip.box.right;
              box.left = Math.max(box.left, left);
              box.right = Math.min(box.right, right);
            }
            if (clip.style.overflowY !== "visible") {
              const scrolls = clip.element !== element && clip.style.direction !== "rtl" && ["auto", "scroll"].includes(clip.style.overflowY);
              const top = scrolls ? clip.box.top - clip.element.scrollTop : clip.box.top;
              const bottom = scrolls ? top + clip.element.scrollHeight : clip.box.bottom;
              box.top = Math.max(box.top, top);
              box.bottom = Math.min(box.bottom, bottom);
            }
          }
          if (otherBoxes.some((other) => other.layer === layer && Math.min(box.right, other.box.right) - Math.max(box.left, other.box.left) > 0.5
            && Math.min(box.bottom, other.box.bottom) - Math.max(box.top, other.box.top) > 0.5)) continue;
          const partWidth = Math.max(0, box.right - box.left);
          const partHeight = Math.max(0, box.bottom - box.top);
          if (Math.min(partWidth, partHeight) > Math.min(areaWidth, areaHeight)) {
            areaWidth = partWidth;
            areaHeight = partHeight;
          }
        }
      }
      if (areaWidth < limits.touch || areaHeight < limits.touch) {
        add("touch", element, { width: rect.width, height: rect.height, minimum: limits.touch, areaWidth, areaHeight });
      }
    }
  }
  if (!hasContent) add("load", "document", { source: "empty-document", message: "Document has no visible text, media or controls" });
  const shifts = findingShifts();
  const shift = shifts.reduce((total, entry) => total + entry.value, 0);
  if (shift > limits.shift) add("shift", shifts.flatMap((entry) => entry.sources)[0] ?? "html", { score: shift, maximum: limits.shift, entries: shifts });
  if (reduced) {
    for (const animation of document.getAnimations()) {
      const timing = animation.effect?.getComputedTiming();
      const duration = timing?.activeDuration;
      if (duration > limits.motionMs && animation.playState === "running") {
        const target = animation.effect?.target;
        motions.push({ selector: selector(target), name: animation.animationName ?? animation.transitionProperty ?? "animation", durationMs: Number.isFinite(duration) ? duration : "infinite" });
      }
    }
    const seen = new Set();
    for (const motion of motions) {
      if (motion.durationMs !== "infinite" && motion.durationMs <= limits.motionMs) continue;
      const key = `${motion.selector}:${motion.name}`;
      if (!seen.has(key)) add("motion", motion.selector, { ...motion, maximumMs: limits.motionMs });
      seen.add(key);
    }
  }
  for (const message of window.__uiCheck.rejections ?? []) add("load", "document", { source: "unhandledrejection", message });
  return findings;
}

export function focusSnapshot() {
  const { elements, visible, selector, parentElement } = window.__uiCheck;
  const all = elements();
  const modals = all.filter((element) => element.matches(":modal"));
  const modal = modals.length === 1 ? modals[0] : modals.find((element) => {
    element.focus({ preventScroll: true });
    return element.matches(":focus");
  });
  const withinModal = (element) => {
    for (let ancestor = element; ancestor; ancestor = parentElement(ancestor)) {
      if (ancestor === modal) return true;
    }
    return false;
  };
  const bodyTabindex = document.body.getAttribute("tabindex");
  document.body.tabIndex = -1;
  document.body.focus({ preventScroll: true });
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  active?.blur();
  if (bodyTabindex === null) document.body.removeAttribute("tabindex");
  else document.body.setAttribute("tabindex", bodyTabindex);
  const properties = ["outline-style", "outline-color", "outline-width", "outline-offset", "box-shadow", "background-color", "color", "border-top-color", "border-right-color", "border-bottom-color", "border-left-color", "border-top-width", "border-right-width", "border-bottom-width", "border-left-width", "text-decoration", "transform", "opacity", "content"];
  const appearance = (element) => {
    const targets = [element, ...element.querySelectorAll("*")];
    let parent = element.parentElement ?? element.getRootNode().host;
    while (parent) { targets.push(parent); parent = parent.parentElement ?? parent.getRootNode().host; }
    return JSON.stringify(targets.map((target) => ["", "::before", "::after"].map((pseudo) => {
      const style = getComputedStyle(target, pseudo || null);
      return properties.map((property) => style.getPropertyValue(property));
    })));
  };
  window.__uiCheck.appearance = appearance;
  window.__uiCheck.focusBefore = new Map(all.filter((element) => visible(element) ||
    (element.tabIndex >= 0 && !element.matches(":disabled,[inert], [inert] *"))).map((element) => [element, appearance(element)]));
  window.__uiCheck.focusSelector = selector;
  return all.filter((element) => (!modal || withinModal(element)) && visible(element) && element.tabIndex >= 0 && !element.matches(":disabled,[inert], [inert] *")).map(selector);
}

export function focusedElement() {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  if (!active || active === document.body || active === document.documentElement) return null;
  const { focusBefore, appearance, selector, focusControl } = window.__uiCheck;
  if (active.matches("iframe,frame")) return { selector: selector(active), frame: true };
  window.__uiCheck.lastFocused = active;
  const control = focusControl(active);
  const rect = control.getBoundingClientRect();
  const baseline = focusBefore.get(control);
  return {
    selector: selector(active),
    changed: baseline !== undefined && baseline !== appearance(control),
    outside: rect.left < -0.5 || rect.top < -0.5 || rect.left > innerWidth + 0.5 || rect.top > innerHeight + 0.5 || (rect.width <= innerWidth && rect.right > innerWidth + 0.5) || (rect.height <= innerHeight && rect.bottom > innerHeight + 0.5),
    values: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, viewportWidth: innerWidth, viewportHeight: innerHeight },
  };
}

export async function measureContrast(limits) {
  const plainValues = (value) => {
    if (Array.isArray(value)) return value.map(plainValues);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .map(([key, entry]) => [key, plainValues(entry)]));
    }
    return value;
  };
  axe.configure({
    checks: [{
      id: "ui-control-contrast",
      evaluate: function (node, options) {
        if (!node.getClientRects().length || getComputedStyle(node).visibility !== "visible" || node.matches(":disabled,[aria-disabled=true]")) return true;
        const color = axe.commons.color;
        const parse = (value) => { const result = new color.Color(); result.parseString(value); return result; };
        const style = getComputedStyle(node);
        const parent = node.parentElement;
        const background = color.getBackgroundColor(parent ?? node);
        const ownBackground = color.getBackgroundColor(node);
        const visible = window.__uiCheck.visible;
        const field = node.matches("textarea,select") || (node.localName === "input" && !["checkbox", "radio", "range", "color", "file"].includes(node.type));
        let drawnText = false;
        if (field) {
          const text = node.localName === "select" ? node.selectedOptions[0]?.textContent : node.value || node.placeholder;
          drawnText = /\S/.test(text ?? "");
        } else {
          const texts = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
          for (let text = texts.nextNode(); text; text = texts.nextNode()) {
            if (/\S/.test(text.textContent) && visible(text.parentElement)) {
              drawnText = true;
              break;
            }
          }
        }
        const drawnIcon = [...node.querySelectorAll("svg,img")].some(visible);
        const parts = [];
        if (!drawnText && !drawnIcon) {
          for (const side of ["Top", "Right", "Bottom", "Left"]) {
            if (parseFloat(style[`border${side}Width`]) > 0 && style[`border${side}Style`] !== "none") {
              const foreground = parse(style[`border${side}Color`]);
              if (foreground.alpha > 0) parts.push({ part: `border${side}`, ratio: color.getContrast(background, foreground) });
            }
          }
          if (!parts.length && parse(style.backgroundColor).alpha > 0 && parent && style.backgroundColor !== getComputedStyle(parent).backgroundColor) {
            parts.push({ part: "background", ratio: color.getContrast(background, parse(style.backgroundColor)) });
          }
        }
        for (const icon of node.querySelectorAll("svg,svg *")) {
          const iconStyle = getComputedStyle(icon);
          if (!icon.getClientRects().length) continue;
          for (const property of ["fill", "stroke"]) {
            if (iconStyle[property] === "none" || iconStyle[property].startsWith("url(")) continue;
            const foreground = parse(iconStyle[property]);
            if (foreground.alpha > 0) parts.push({ part: property, ratio: color.getContrast(ownBackground, foreground) });
          }
        }
        const failing = parts.filter((part) => part.ratio !== null && part.ratio < options.minimum);
        this.data({ minimum: options.minimum, parts });
        return !failing.length;
      },
      options: { minimum: limits.controlContrast },
    }],
    rules: [{ id: "ui-control-contrast", selector: "button,input:not([type=hidden]),textarea,select,[role=button],[role=checkbox],[role=radio],[role=switch],[role=slider]", any: ["ui-control-contrast"], tags: ["wcag1411"] }],
  });
  const result = await axe.run(document, {
    runOnly: { type: "rule", values: ["color-contrast", "ui-control-contrast"] },
    rules: { "color-contrast": { options: { contrastRatio: { normal: { expected: limits.textContrast }, large: { expected: limits.largeContrast } } } } },
  });
  const findings = [];
  for (const violation of [...result.violations, ...result.incomplete]) {
    for (const node of violation.nodes) {
      const checks = [...node.any, ...node.all, ...node.none];
      const measured = checks.map((check) => check.data === undefined ? null : plainValues(check.data)).filter(Boolean);
      const measuredFailure = measured.some((data) => typeof data.contrastRatio === "number" && data.contrastRatio < parseFloat(data.expectedContrastRatio));
      if (result.violations.includes(violation) || (violation.id === "ui-control-contrast" && measuredFailure)) {
        findings.push({ kind: "contrast", selector: node.target.flat(Infinity).join(" >>> "), values: { rule: violation.id, measurements: measured, message: node.failureSummary } });
      }
    }
  }
  return findings;
}
