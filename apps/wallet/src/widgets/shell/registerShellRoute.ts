/**
 * Route registration. Each view group registers its views from its own file at
 * module load; the shell code does not change when a route is added.
 */
import type { ComponentType } from 'react';
import {
  DESKTOP_FORM,
  isShellRouteName,
  isTabRoute,
  normalizeRoute,
  PAGE_RE,
  ROUTE_KIND,
  ROUTE_PARENT,
  type DesktopForm,
  type DesktopLayout,
  type ShellRoute,
  type ShellRouteKind,
  type ShellRouteName,
  type TabRoute,
} from '@/domains/shell';
import type { NavigatorConfig } from './navigator';

export type ShellRouteComponent = ComponentType<{ route: ShellRoute }>;

export interface ShellRouteDefinition {
  /** Must also be in `SHELL_ROUTE_NAMES` (domains/shell). */
  screen: ShellRouteName;
  kind: ShellRouteKind;
  /** Cold-link parent; must match `ROUTE_PARENT`. */
  parent: TabRoute | ShellRouteName;
  component: ShellRouteComponent;
  /**
   * Pages keyed by `page` path. A segment `:name` matches one slug segment; a last
   * segment `*` matches one or more remaining segments.
   */
  pages?: Record<string, ShellRouteComponent>;
  /** The sheet may call `setDirty`. */
  dirtyAware?: boolean;
  /**
   * Presentation on the desktop interface; unset fields take the default of `DESKTOP_FORM`.
   * `pages` is keyed by page path pattern (as `pages` above) and sets a page's own form and width.
   */
  desktop?: {
    layout?: DesktopLayout;
    form?: DesktopForm;
    width?: DesktopWidth;
    pages?: Record<string, DesktopPageHint>;
  };
}

/**
 * Desktop presentation of one page of a route: unset fields take the route's. `layout` is the page region's
 * layout while this page is on top (e.g. a 'form' root with a 'wide' detail page).
 */
export interface DesktopPageHint {
  layout?: DesktopLayout;
  form?: DesktopForm;
  width?: DesktopWidth;
}

/** Width of a dialog, alertdialog or form column on the desktop interface. */
export type DesktopWidth = 420 | 480 | 512;

const registry = new Map<ShellRouteName, ShellRouteDefinition>();

/**
 * Registers a route. A later registration of the same screen replaces its
 * component and adds its pages to the pages already registered.
 */
export function registerShellRoute(def: ShellRouteDefinition): void {
  if (!isShellRouteName(def.screen)) {
    throw new Error(`Shell route ${String(def.screen)} is not a route name`);
  }
  if (ROUTE_KIND[def.screen] !== def.kind) {
    throw new Error(`Shell route ${def.screen} must be registered as ${ROUTE_KIND[def.screen]}`);
  }
  if (ROUTE_PARENT[def.screen] !== def.parent) {
    throw new Error(
      `Shell route ${def.screen} must name ${ROUTE_PARENT[def.screen]} as its parent`
    );
  }
  for (const key of Object.keys(def.pages ?? {})) {
    if (!isPagePattern(key)) throw new Error(`Shell page ${def.screen}/${key} is not a page path`);
  }
  for (const key of Object.keys(def.desktop?.pages ?? {})) {
    if (!isPagePattern(key)) {
      throw new Error(`Shell desktop page ${def.screen}/${key} is not a page path`);
    }
  }
  const previous = registry.get(def.screen);
  const desktop =
    def.desktop || previous?.desktop
      ? {
          ...(previous?.desktop ?? {}),
          ...(def.desktop ?? {}),
          pages: { ...(previous?.desktop?.pages ?? {}), ...(def.desktop?.pages ?? {}) },
        }
      : undefined;
  registry.set(def.screen, {
    ...def,
    pages: { ...(previous?.pages ?? {}), ...(def.pages ?? {}) },
    dirtyAware: def.dirtyAware ?? previous?.dirtyAware,
    desktop,
  });
}

/** The registration of a route (for the desktop host), or undefined when none exists. */
export function getShellRoute(screen: ShellRouteName): ShellRouteDefinition | undefined {
  return registry.get(screen);
}

/** Removes every registration (cases only). */
export function resetShellRoutes(): void {
  registry.clear();
}

// ── session hosts ──────────────────────────────────────────────────────────
// A host is a component that a widget needs mounted once for the whole signed-in session, on both
// interfaces (e.g. the account setup host, which outlives the dialog that starts its flow, R42).
// The widget registers it beside its routes (in its shell-route file); the shell mounts every
// registered host once in its signed-in branch (`ShellSessionHosts`). Registering an id again
// replaces the earlier component.
const hosts = new Map<string, ComponentType>();
const hostListeners = new Set<() => void>();
let hostList: readonly (readonly [string, ComponentType])[] = [];

export function registerShellHost(id: string, component: ComponentType): void {
  if (hosts.get(id) === component) return;
  hosts.set(id, component);
  hostList = [...hosts];
  hostListeners.forEach((l) => l());
}

/** The registered session hosts, in registration order. */
export function shellHosts(): readonly (readonly [string, ComponentType])[] {
  return hostList;
}

export function subscribeShellHosts(listener: () => void): () => void {
  hostListeners.add(listener);
  return () => {
    hostListeners.delete(listener);
  };
}

/** Removes every session host (cases only). */
export function resetShellHosts(): void {
  hosts.clear();
  hostList = [];
  hostListeners.forEach((l) => l());
}

export function shellRouteDefinition(name: ShellRouteName): ShellRouteDefinition | undefined {
  return registry.get(name);
}

function isPagePattern(key: string): boolean {
  const segments = key.split('/');
  if (segments.length < 1 || segments.length > 3) return false;
  return segments.every(
    (segment, index) =>
      /^[a-z0-9-]+$/.test(segment) ||
      /^:[a-z][a-zA-Z0-9]*$/.test(segment) ||
      (segment === '*' && index === segments.length - 1)
  );
}

function matches(pattern: string, path: string): boolean {
  const want = pattern.split('/');
  const have = path.split('/');
  for (let i = 0; i < want.length; i += 1) {
    const segment = want[i];
    if (segment === '*') return have.length > i;
    if (i >= have.length) return false;
    if (segment.startsWith(':')) continue;
    if (segment !== have[i]) return false;
  }
  return want.length === have.length;
}

/** The key of `pages` a page path matches (exact keys win over patterns), or undefined. */
export function matchPagePattern(
  pages: Readonly<Record<string, unknown>> | undefined,
  path: string
): string | undefined {
  if (!pages || !PAGE_RE.test(path)) return undefined;
  if (path in pages) return path;
  const keys = Object.keys(pages).sort((a, b) => b.split(':').length - a.split(':').length);
  const ordered = [...keys.filter((k) => !k.includes('*')), ...keys.filter((k) => k.includes('*'))];
  return ordered.find((pattern) => matches(pattern, path));
}

/** The component registered for a page path (exact keys win over patterns). */
export function shellPageComponent(
  name: ShellRouteName,
  path: string
): ShellRouteComponent | undefined {
  const pages = registry.get(name)?.pages;
  const key = matchPagePattern(pages, path);
  return key && pages ? pages[key] : undefined;
}

/** How the desktop interface presents a route (its page included): registration hint, else the default. */
export function desktopPresentation(route: ShellRoute): {
  layout: DesktopLayout;
  form: DesktopForm;
  width?: DesktopWidth;
} {
  const fallback = DESKTOP_FORM[route.name];
  const hint = registry.get(route.name)?.desktop;
  const layout = hint?.layout ?? fallback.layout;
  const form = hint?.form ?? fallback.form;
  const page = 'page' in route ? route.page : undefined;
  if (page !== undefined) {
    const key = matchPagePattern(hint?.pages, page);
    const own = key ? hint?.pages?.[key] : undefined;
    // Settings pages are panes unless the registration says otherwise.
    const pageForm = own?.form ?? (route.name === 'settings' ? 'pane' : form);
    return { layout: own?.layout ?? layout, form: pageForm, width: own?.width ?? hint?.width };
  }
  return { layout, form, width: hint?.width };
}

export function isShellRouteRegistered(name: ShellRouteName): boolean {
  return isTabRoute(name) || registry.has(normalizeRoute({ name } as ShellRoute).route.name);
}

/** Navigator config over the registry: tab roots are always available. */
export const registryConfig: NavigatorConfig = {
  hasRoute: isShellRouteRegistered,
  hasPage: (name, path) => shellPageComponent(name, path) !== undefined,
  desktopForm: (route) => desktopPresentation(route).form,
};
