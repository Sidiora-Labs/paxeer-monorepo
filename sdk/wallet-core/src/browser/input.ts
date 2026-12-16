export interface BrowserViewport {
  width: number;
  height: number;
  dpr: number;
}

export interface BrowserTouchPoint {
  id: number;
  x: number;
  y: number;
  radiusX?: number;
  radiusY?: number;
  force?: number;
}

export type BrowserInput =
  | { type: 'pointer'; action: 'down' | 'up' | 'move'; x: number; y: number;
      button?: 'none' | 'left' | 'middle' | 'right' | 'back' | 'forward';
      buttons?: number; modifiers?: number; clickCount?: number }
  | { type: 'touch'; action: 'start' | 'move' | 'end' | 'cancel'; points: BrowserTouchPoint[]; modifiers?: number }
  | { type: 'wheel'; x: number; y: number; deltaX: number; deltaY: number; modifiers?: number }
  | { type: 'key'; action: 'down' | 'up'; key: string; code?: string; modifiers?: number; repeat?: boolean }
  | { type: 'text'; text: string }
  | { type: 'nav'; action: 'back' | 'forward' | 'reload' }
  | { type: 'nav'; action: 'go'; url: string }
  | { type: 'tab'; action: 'new'; url?: string }
  | { type: 'tab'; action: 'close' | 'activate'; id: string }
  | ({ type: 'viewport' } & BrowserViewport);

function finite(value: number, name: string, minimum = -Infinity): number {
  if (!Number.isFinite(value) || value < minimum) throw new TypeError(`Invalid ${name}.`);
  return value;
}

function integer(value: number, name: string, minimum: number, maximum = Number.MAX_SAFE_INTEGER): number {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new TypeError(`Invalid ${name}.`);
  return value;
}

function text(value: string, name: string, allowEmpty = false): string {
  if (typeof value !== 'string' || (!allowEmpty && !value)) throw new TypeError(`Invalid ${name}.`);
  return value;
}

function choice<T extends string>(value: T, allowed: readonly string[]): T {
  if (!allowed.includes(value)) throw new TypeError('Invalid browser input action.');
  return value;
}

export function browserPageUrl(value: string): string {
  text(value, 'page URL');
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password) throw new TypeError('An HTTPS page URL is required.');
  return value;
}

export function browserViewport(value: BrowserViewport): BrowserViewport {
  const dpr = finite(value.dpr, 'pixel ratio', 0);
  if (dpr === 0) throw new TypeError('Invalid pixel ratio.');
  return {
    width: integer(value.width, 'viewport width', 1),
    height: integer(value.height, 'viewport height', 1),
    dpr,
  };
}

export function encodeBrowserInput(input: BrowserInput): string {
  const modifiers = 'modifiers' in input && input.modifiers !== undefined
    ? { modifiers: integer(input.modifiers, 'modifiers', 0, 15) } : {};
  switch (input.type) {
    case 'pointer':
      return JSON.stringify({
        type: input.type, action: choice(input.action, ['down', 'up', 'move']),
        x: finite(input.x, 'x'), y: finite(input.y, 'y'), ...modifiers,
        ...(input.button === undefined ? {} : { button: choice(input.button, ['none', 'left', 'middle', 'right', 'back', 'forward']) }),
        ...(input.buttons === undefined ? {} : { buttons: integer(input.buttons, 'buttons', 0, 31) }),
        ...(input.clickCount === undefined ? {} : { clickCount: integer(input.clickCount, 'click count', 0) }),
      });
    case 'touch': {
      const ids = new Set<number>();
      const points = input.points.map((point) => {
        const id = integer(point.id, 'touch id', 0);
        if (ids.has(id)) throw new TypeError('Duplicate touch id.');
        ids.add(id);
        if (point.force !== undefined && point.force > 1) throw new TypeError('Invalid touch force.');
        return {
          id, x: finite(point.x, 'x'), y: finite(point.y, 'y'),
          ...(point.radiusX === undefined ? {} : { radiusX: finite(point.radiusX, 'touch radius', 0) }),
          ...(point.radiusY === undefined ? {} : { radiusY: finite(point.radiusY, 'touch radius', 0) }),
          ...(point.force === undefined ? {} : { force: finite(point.force, 'touch force', 0) }),
        };
      });
      return JSON.stringify({ type: input.type, action: choice(input.action, ['start', 'move', 'end', 'cancel']), points, ...modifiers });
    }
    case 'wheel':
      return JSON.stringify({ type: input.type, x: finite(input.x, 'x'), y: finite(input.y, 'y'),
        deltaX: finite(input.deltaX, 'horizontal scroll'), deltaY: finite(input.deltaY, 'vertical scroll'), ...modifiers });
    case 'key':
      if (input.repeat !== undefined && typeof input.repeat !== 'boolean') throw new TypeError('Invalid key repeat.');
      return JSON.stringify({ type: input.type, action: choice(input.action, ['down', 'up']), key: text(input.key, 'key'),
        ...(input.code === undefined ? {} : { code: text(input.code, 'key code') }),
        ...(input.repeat === undefined ? {} : { repeat: input.repeat }), ...modifiers });
    case 'text':
      return JSON.stringify({ type: input.type, text: text(input.text, 'text', true) });
    case 'nav':
      return JSON.stringify({ type: input.type, action: choice(input.action, ['back', 'forward', 'reload', 'go']),
        ...(input.action === 'go' ? { url: browserPageUrl(input.url) } : {}) });
    case 'tab':
      return JSON.stringify({ type: input.type, action: choice(input.action, ['new', 'close', 'activate']),
        ...(input.action === 'new'
          ? input.url === undefined ? {} : { url: browserPageUrl(input.url) }
          : { id: text(input.id, 'tab id') }) });
    case 'viewport':
      return JSON.stringify({ type: input.type, ...browserViewport(input) });
    default:
      throw new TypeError('Unknown browser input type.');
  }
}

export function encodeFrameAck(seq: number): string {
  return JSON.stringify({ type: 'ack', seq: integer(seq, 'frame sequence', 0, 0xffffffff) });
}
