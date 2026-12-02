import { readFileSync } from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/postcss';
import postcss from 'postcss';
import { expect, test } from 'vitest';
import config from '../../tailwind.config';

const stylesheet = path.resolve(__dirname, '../app/globals.css');

async function hover_utilities_apply_only_to_hovering_pointers() {
  const source = postcss.parse(readFileSync(stylesheet, 'utf8'));
  const variants: string[] = [];
  source.walkAtRules('custom-variant', (rule) => {
    if (rule.params.split(/\s+/)[0] === 'hover') variants.push(rule.toString());
  });
  expect(variants).toHaveLength(1);
  const compiled = await postcss([tailwindcss()]).process(
    `@import 'tailwindcss' source(none);\n${variants[0]}\n@source inline('hover:opacity-50');`,
    { from: stylesheet }
  );
  const guardedRules = new Set<postcss.Rule>();
  compiled.root.walkAtRules('media', (media) => {
    if (media.params === '(hover: hover)') {
      media.walkRules((rule) => {
        guardedRules.add(rule);
      });
    }
  });
  const hoverRules: string[] = [];
  compiled.root.walkRules((rule) => {
    if (rule.selector !== '&:hover') return;
    hoverRules.push(rule.selector);
    expect(guardedRules.has(rule)).toBe(true);
  });
  expect(hoverRules.length).toBeGreaterThan(0);
}

function global_styles_preserve_each_controls_fill_and_ink() {
  const source = postcss.parse(readFileSync(stylesheet, 'utf8'));
  source.walkRules((rule) => {
    expect(rule.selector).not.toMatch(/\[class\s*[*^]=\s*['"]\s*bg-pax-/);
    expect(rule.selector).not.toContain('.pax-filled-field');
    rule.walkDecls((declaration) => {
      if (!/(?:button|input|textarea|select|\[role)/.test(rule.selector)) return;
      expect(declaration.prop).not.toMatch(/^--color-(?:text|surface|status|action)-/);
    });
  });
}

function indicator_utilities_use_the_catalogues_contrasting_roles() {
  expect(config.theme.extend.colors.pax.track).toBe('var(--color-control-track)');
  expect(config.theme.extend.colors.pax['step-idle']).toBe('var(--color-control-step-idle)');
}

test(
  hover_utilities_apply_only_to_hovering_pointers,
  hover_utilities_apply_only_to_hovering_pointers
);
test(
  global_styles_preserve_each_controls_fill_and_ink,
  global_styles_preserve_each_controls_fill_and_ink
);
test(
  indicator_utilities_use_the_catalogues_contrasting_roles,
  indicator_utilities_use_the_catalogues_contrasting_roles
);
