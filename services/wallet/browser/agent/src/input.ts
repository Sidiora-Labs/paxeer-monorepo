import type { CDPSession } from 'playwright-core';

export interface Viewport { width: number; height: number; dpr: number }
export function viewport(value: Record<string, unknown>): Viewport {
  return { width: integer(value.width, 1, 4096), height: integer(value.height, 1, 4096), dpr: number(value.dpr, 0.5, 4) };
}
function number(value: unknown, min = -1_000_000, max = 1_000_000): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new TypeError('Invalid input number.');
  return value;
}
export function integer(value: unknown, min: number, max: number): number {
  const result = number(value, min, max);
  if (!Number.isInteger(result)) throw new TypeError('Invalid input integer.');
  return result;
}
export function text(value: unknown, maximum = 8192): string {
  if (typeof value !== 'string' || value.length > maximum) throw new TypeError('Invalid input text.');
  return value;
}
export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid input.');
  return value as Record<string, unknown>;
}
export function choice<T extends string>(value: unknown, choices: readonly T[]): T {
  if (!choices.includes(value as T)) throw new TypeError('Invalid input action.');
  return value as T;
}

export async function dispatchInput(cdp: CDPSession, input: Record<string, unknown>): Promise<void> {
  const modifiers = input.modifiers === undefined ? 0 : integer(input.modifiers, 0, 15);
  switch (input.type) {
    case 'pointer': {
      const action = choice(input.action, ['down', 'up', 'move']);
      await cdp.send('Input.dispatchMouseEvent', {
        type: action === 'down' ? 'mousePressed' : action === 'up' ? 'mouseReleased' : 'mouseMoved',
        x: number(input.x), y: number(input.y), modifiers,
        button: choice(input.button ?? (action === 'move' ? 'none' : 'left'), ['none', 'left', 'middle', 'right', 'back', 'forward'] as const),
        buttons: integer(input.buttons ?? (action === 'down' ? 1 : 0), 0, 31),
        clickCount: integer(input.clickCount ?? (action === 'move' ? 0 : 1), 0, 3),
      });
      break;
    }
    case 'wheel':
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: number(input.x), y: number(input.y), deltaX: number(input.deltaX), deltaY: number(input.deltaY), modifiers });
      break;
    case 'touch': {
      const action = choice(input.action, ['start', 'move', 'end', 'cancel']);
      if (!Array.isArray(input.points) || input.points.length > 10) throw new TypeError('Invalid touch points.');
      const touchPoints = input.points.map((value) => {
        const point = record(value);
        return { id: integer(point.id, 0, 100), x: number(point.x), y: number(point.y), radiusX: number(point.radiusX ?? 1, 0, 100), radiusY: number(point.radiusY ?? 1, 0, 100), force: number(point.force ?? 1, 0, 1) };
      });
      if (new Set(touchPoints.map((point) => point.id)).size !== touchPoints.length ||
        ((action === 'end' || action === 'cancel') && touchPoints.length !== 0)) throw new TypeError('Invalid touch points.');
      await cdp.send('Input.dispatchTouchEvent', { type: `touch${action[0]!.toUpperCase()}${action.slice(1)}` as 'touchStart', touchPoints, modifiers });
      break;
    }
    case 'key': {
      const action = choice(input.action, ['down', 'up']);
      if (input.repeat !== undefined && typeof input.repeat !== 'boolean') throw new TypeError('Invalid key repeat.');
      const key = text(input.key, 100);
      await cdp.send('Input.dispatchKeyEvent', {
        type: action === 'up' ? 'keyUp' : 'keyDown', key, code: text(input.code ?? '', 100), modifiers,
        autoRepeat: input.repeat === true,
        windowsVirtualKeyCode: ({ Enter: 13, Tab: 9, Backspace: 8, Escape: 27, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Delete: 46 } as Record<string, number>)[key] ?? (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0),
        text: action === 'down' && key.length === 1 && !(modifiers & 6) ? key : undefined,
      });
      break;
    }
    case 'text': await cdp.send('Input.insertText', { text: text(input.text) }); break;
    default: throw new TypeError('Unknown input type.');
  }
}
