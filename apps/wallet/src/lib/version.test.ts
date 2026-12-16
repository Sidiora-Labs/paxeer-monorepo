// @vitest-environment jsdom
import { readFile, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { createElement, type ReactNode } from 'react';
import { MotionConfig } from 'framer-motion';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { mount, type Mounted } from '@/account/test/render';
import PrivacyPage from '@/app/privacy/page';
import { DesktopFooter, WALLET_VERSION as FOOTER_VERSION } from '@/components/nav/DesktopFooter';
import { WhatsNewModal } from '@/components/ui/WhatsNewModal';
import { announcementRepository } from '@/platform/storage/repositories';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { AboutPage, APP_VERSION } from '@/widgets/settings/pages/AboutPage';
import { WALLET_VERSION, WALLET_VERSION_LABEL } from './version';

const views: Mounted[] = [];

beforeEach(() => localStorage.clear());
afterEach(async () => {
  for (const view of views.splice(0)) await view.unmount();
  localStorage.clear();
});

async function render(node: ReactNode) {
  const view = await mount(
    createElement(LocaleProvider, null, createElement(MotionConfig, { isStatic: true }, node))
  );
  views.push(view);
  return view;
}

test('the package supplies the version and compatibility exports', async () => {
  const { version } = JSON.parse(await readFile(join(__dirname, '../../package.json'), 'utf8'));
  expect(WALLET_VERSION).toBe(version);
  expect(WALLET_VERSION_LABEL).toBe(`v${version}`);
  expect(APP_VERSION).toBe(WALLET_VERSION_LABEL);
  expect(FOOTER_VERSION).toBe(WALLET_VERSION);
});

test('About, announcements, privacy and the desktop footer render the package version', async () => {
  const about = await render(createElement(AboutPage, { environment: null }));
  expect(about.container.textContent).toContain(`Paxeer Wallet ${WALLET_VERSION_LABEL}`);

  const announcement = await render(createElement(WhatsNewModal));
  expect(announcement.text('[role="dialog"]')).toContain(`Version ${WALLET_VERSION}`);

  const privacy = await render(createElement(PrivacyPage));
  expect(privacy.all('p').some((p) =>
    p.textContent === `Paxeer Wallet ${WALLET_VERSION_LABEL} \u2014 Paxeer Network`
  )).toBe(true);

  const footer = await render(createElement(DesktopFooter));
  expect(footer.text('[data-footer-version]')).toBe(`Version ${WALLET_VERSION}`);
  for (const view of views) {
    expect(view.container.textContent).not.toMatch(/Paxport v1\.0\.0|Version 1\.2\.0/);
  }
});

test('an already dismissed announcement stays dismissed across package versions', async () => {
  announcementRepository.write('1.2.0');
  const view = await render(createElement(WhatsNewModal));
  expect(view.query('[role="dialog"]')).toBeNull();
  expect(announcementRepository.read()).toBe('1.2.0');
});

test('production source has no obsolete version literals beyond the stored announcement id', async () => {
  const sourceRoot = join(__dirname, '..');
  const violations: string[] = [];
  async function scan(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = join(directory, entry.name);
      if (entry.isDirectory()) {
        await scan(file);
        continue;
      }
      if (/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(entry.name) || file === join(__dirname, 'version.ts')) continue;
      let source = await readFile(file, 'utf8');
      if (file === join(sourceRoot, 'components/ui/WhatsNewModal.tsx')) {
        // This stable storage id is required to preserve existing dismissals.
        source = source.replace(/^const WHATS_NEW_ANNOUNCEMENT = '1\.2\.0';$/m, '');
      }
      if (/\bv\d+\.\d+\.\d+\b|\b1\.2\.0\b|Paxport v/.test(source)) {
        violations.push(relative(sourceRoot, file));
      }
    }
  }
  await scan(sourceRoot);
  expect(violations).toEqual([]);
});
