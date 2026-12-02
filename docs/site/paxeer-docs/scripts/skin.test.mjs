import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import test from 'node:test'
import postcss from 'postcss'

const site = new URL('../', import.meta.url)
const foundations = new URL('../../../apps/explorer/toolkit/theme/foundations/', site)
const read = url => readFile(url, 'utf8')
const tokenRoles = {
  canvas: 'canvas',
  ink: 'textPrimary',
  muted: 'textSecondary',
  surface: 'surface',
  raised: 'raised',
  hover: 'accentSoft',
  line: 'hairline',
  control: 'borderStrong',
  error: 'negative',
  'error-surface': 'surface',
  subtle: 'textMuted',
  accent: 'accent',
  'on-accent': 'onAccent',
  positive: 'positive',
  'positive-surface': 'positiveSoft',
  warning: 'warning',
  'warning-surface': 'warningSoft',
  header: 'headerBar',
  'chart-start': 'chartAreaStart',
  'chart-stop': 'chartAreaStop',
}
const builtTokens = {
  '--shadow-color': 'var(--role-line)',
  '--shadow-sm': 'none',
  '--shadow-lg': '0 0 0 1px var(--shadow-color)',
  '--control-active-background': 'var(--role-hover)',
  '--color-transparent': 'var(--role-chart-stop)',
  '--color-backdrop': 'color-mix(in srgb, var(--palette-canvas-dark) 60%, var(--color-transparent))',
  '--color-media-scrim': 'color-mix(in srgb, var(--palette-canvas-dark) 72%, var(--color-transparent))',
  '--color-on-media': 'var(--palette-canvas-light)',
  '--color-on-media-muted': 'var(--palette-surface-light)',
  '--color-media-hover': 'color-mix(in srgb, var(--color-on-media) 12%, var(--color-transparent))',
  '--color-print-ink': 'var(--palette-ink-light)',
  '--color-print-canvas': 'var(--palette-canvas-light)',
  '--color-print-surface': 'var(--palette-surface-light)',
  '--color-print-muted': 'var(--palette-muted-light)',
  '--color-print-line': 'var(--palette-control-light)',
}
const forcedTokens = {
  '--color-forced-ink': 'CanvasText',
  '--color-forced-canvas': 'Canvas',
  '--color-forced-highlight': 'Highlight',
  '--color-forced-button': 'ButtonText',
}
const literalColour = /#[\da-f]{3,8}\b|\brgba?\([^)]*\)|\bhsla?\([^)]*\)|\bokl(?:ab|ch)\([^)]*\)|(?<![\w-])(?:white|black|transparent)(?![\w-])/gi

function canonical(value) {
  return value.toLowerCase().replace(/\s+/g, '')
}

function paletteRoles(source, scheme) {
  const block = source.match(new RegExp(`const ${scheme}_ROLES = \\{([\\s\\S]*?)\\n\\};`))
  assert.ok(block, `${scheme} palette`)
  const roles = Object.fromEntries([...block[1].matchAll(/(\w+):\s*'([^']+)'/g)].map(([, name, value]) => [name, value]))
  assert.equal(Object.keys(roles).length, 20)
  return roles
}

function declarations(rule) {
  return Object.fromEntries(rule.nodes.filter(node => node.type === 'decl').map(node => [node.prop, node.value]))
}

function ruleAt(css, selector, parentType = 'root', parentName) {
  const rules = []
  css.walkRules(selector, rule => {
    if (rule.parent.type === parentType && (!parentName || rule.parent.name === parentName)) rules.push(rule)
  })
  assert.equal(rules.length, 1, `${selector} in ${parentName || parentType}`)
  return declarations(rules[0])
}

function colourComponents(value) {
  if (value.startsWith('#')) {
    assert.match(value, /^#[\da-f]{6}$/i)
    return [1, 3, 5].map(offset => parseInt(value.slice(offset, offset + 2), 16)).concat(1)
  }
  assert.match(value, /^rgba\([\d.,\s]+\)$/)
  return value.match(/[\d.]+/g).map(Number)
}

function composite(foreground, background) {
  const [r, g, b, alpha] = foreground
  return [r, g, b].map((channel, index) => channel * alpha + background[index] * (1 - alpha)).concat(1)
}

function contrast(first, second) {
  const luminance = colour => colour.slice(0, 3).map(channel => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0)
  const values = [luminance(first), luminance(second)].sort((a, b) => b - a)
  return (values[0] + 0.05) / (values[1] + 0.05)
}

async function docs_tokens_are_roles_of_the_explorer_palette() {
  const palette = await read(new URL('palette.ts', foundations))
  const source = await read(new URL('src/styles/tokens.css', site))
  const css = postcss.parse(source)
  const root = ruleAt(css, ':root')
  const autoDark = ruleAt(css, ':root:not(.light)', 'atrule', 'media')
  const dark = ruleAt(css, 'html.dark')
  const adaptive = ruleAt(css, ':root, html.light, html.dark', 'atrule', 'supports')
  const paletteNames = new Set()
  const allowedColours = new Set()
  for (const scheme of ['LIGHT', 'DARK']) {
    const roles = paletteRoles(palette, scheme)
    for (const value of Object.values(roles)) {
      colourComponents(value)
      allowedColours.add(canonical(value))
    }
    for (const [token, role] of Object.entries(tokenRoles)) {
      const name = `--palette-${token}-${scheme.toLowerCase()}`
      paletteNames.add(name)
      assert.equal(canonical(root[name]), canonical(roles[role]), `${name} = ${scheme}.${role}`)
      assert.equal(root[`--role-${token}`], `var(--palette-${token}-light)`)
      assert.equal(autoDark[`--role-${token}`], `var(--palette-${token}-dark)`)
      assert.equal(dark[`--role-${token}`], `var(--palette-${token}-dark)`)
      assert.equal(adaptive[`--role-${token}`], `light-dark(var(--palette-${token}-light), var(--palette-${token}-dark))`)
    }
    for (const backgroundRole of ['canvas', 'surface', 'raised']) {
      const background = colourComponents(roles[backgroundRole])
      for (const textRole of ['textPrimary', 'textSecondary']) {
        assert.ok(contrast(colourComponents(roles[textRole]), background) >= 4.5, `${scheme}.${textRole} on ${backgroundRole}`)
      }
      assert.ok(contrast(composite(colourComponents(roles.borderStrong), background), background) >= 3, `${scheme}.borderStrong on ${backgroundRole}`)
    }
    for (const [foreground, backgroundToken] of [['error', 'error-surface'], ['positive', 'positive-surface'], ['warning', 'warning-surface']]) {
      const foregroundValue = root[`--palette-${foreground}-${scheme.toLowerCase()}`]
      const backgroundValue = root[`--palette-${backgroundToken}-${scheme.toLowerCase()}`]
      const background = composite(colourComponents(backgroundValue), colourComponents(roles.canvas))
      assert.ok(contrast(colourComponents(foregroundValue), background) >= 4.5, `${scheme}.${foreground} on ${backgroundToken}`)
    }
    assert.ok(contrast(colourComponents(roles.onAccent), colourComponents(roles.accent)) >= 4.5, `${scheme}.onAccent on accent`)
  }
  for (const [name, value] of Object.entries({ ...builtTokens, ...forcedTokens })) assert.equal(root[name], value, name)
  for (const value of source.match(literalColour) || []) assert.ok(allowedColours.has(canonical(value)), `Palette colour: ${value}`)
  css.walkDecls(declaration => {
    if (declaration.prop.startsWith('--palette-')) assert.ok(paletteNames.has(declaration.prop), declaration.prop)
    if (/^--(?:color-|shadow-|control-active-background)/.test(declaration.prop)) {
      assert.ok(declaration.prop in builtTokens || declaration.prop in forcedTokens, declaration.prop)
    }
    for (const [, name] of declaration.value.matchAll(/var\((--[\w-]+)/g)) {
      assert.ok(name in root || ['--font-inter', '--font-jetbrains-mono'].includes(name), `Defined token ${name}`)
    }
  })
}
test(docs_tokens_are_roles_of_the_explorer_palette)

async function docs_supplied_layer_writes_no_colour_family_or_radius_of_its_own(t) {
  const directory = new URL('src/styles/supplied/', site)
  const files = (await readdir(directory)).sort()
  assert.equal(files.length, 20)
  const tokens = ruleAt(postcss.parse(await read(new URL('src/styles/tokens.css', site))), ':root')
  const iconFamilies = new Set(['"Google Symbols"', '"Material Symbols Outlined"'])
  let pictures = 0
  let signFaces = 0
  let inheritedSignFaces = 0
  const violations = []
  for (const file of files) {
    assert.ok(file.endsWith('.css'), file)
    const css = postcss.parse(await read(new URL(file, directory)), { from: file })
    const declaredSignSelectors = new Set()
    css.walkDecls('font-family', declaration => {
      if (iconFamilies.has(declaration.value)) {
        for (const selector of declaration.parent.selectors) declaredSignSelectors.add(selector)
      }
    })
    css.walkDecls(declaration => {
      const location = `${file}:${declaration.source.start.line} ${declaration.prop}`
      const value = declaration.value.replace(/url\(\s*(?:"data:image\/[^"\n]*"|'data:image\/[^'\n]*'|data:image\/[^)\n]*)\s*\)/gi, () => {
        pictures += 1
        return 'url(image)'
      })
      try {
        assert.doesNotMatch(value, /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab)\(/i, location)
        assert.doesNotMatch(value, /(?<![\w-])(?:white|black|transparent)(?![\w-])/i, location)
        if (declaration.prop === 'font-family') {
          if (iconFamilies.has(value)) signFaces += 1
          else if (value === 'inherit') {
            for (const selector of declaration.parent.selectors) {
              const sign = selector.trim().split(/\s+/).at(-1)
              assert.match(sign, /^\.icon-[\w-]+::before$/, location)
              assert.ok(declaredSignSelectors.has(sign.replace(/::before$/, '')), `${location}: declared sign family for ${sign}`)
            }
            inheritedSignFaces += 1
          }
          else assert.ok(['var(--font-sans)', 'var(--font-mono)'].includes(value), location)
        }
        if (/radius|^--shape-corner/.test(declaration.prop)) {
          assert.doesNotMatch(value, /(?<![\w-])\d*\.?\d+(?:px|rem|em|%)/i, location)
        }
        for (const [, name] of value.matchAll(/var\((--(?:role-|color-|radius-|font-(?:sans|mono))[\w-]*)/g)) assert.ok(name in tokens, `${location}: ${name}`)
        assert.doesNotMatch(value, /var\(--[\w-]*var\(/, location)
      } catch (error) {
        if (!(error instanceof assert.AssertionError)) throw error
        violations.push(`${location}: ${error.message}`)
      }
    })
  }
  assert.deepEqual(violations, [], violations.join('\n'))
  assert.equal(pictures, 0)
  assert.equal(signFaces, 31)
  assert.equal(inheritedSignFaces, 30)
  t.diagnostic(`Embedded pictures: ${pictures}; sign faces: ${signFaces}; inherited sign faces: ${inheritedSignFaces}`)
}
test(docs_supplied_layer_writes_no_colour_family_or_radius_of_its_own)

async function docs_layout_loads_the_two_families_of_the_explorer() {
  const typography = await read(new URL('typography.ts', foundations))
  const borders = await read(new URL('borders.ts', foundations))
  const shadows = await read(new URL('shadows.ts', foundations))
  const layout = await read(new URL('src/app/layout.tsx', site))
  const tokens = ruleAt(postcss.parse(await read(new URL('src/styles/tokens.css', site))), ':root')
  const body = typography.match(/BODY_TYPEFACE\s*=.*?\?\?\s*'([^,']+)/)?.[1]
  const mono = typography.match(/MONO_TYPEFACE\s*=\s*'"([^"]+)"/)?.[1]
  assert.equal(body, 'Inter')
  assert.equal(mono, 'JetBrains Mono')
  const fontLoads = [...layout.matchAll(/const\s+(\w+)\s*=\s*(\w+)\(\{([\s\S]*?)\}\)/g)]
  assert.equal(fontLoads.length, 2)
  for (const [family, variable, stack, fallback] of [
    [body, '--font-inter', '--font-sans', 'system-ui, -apple-system, "Segoe UI", Arial, sans-serif'],
    [mono, '--font-jetbrains-mono', '--font-mono', 'ui-monospace, "SFMono-Regular", Consolas, "Liberation Mono", monospace'],
  ]) {
    const loader = family.replaceAll(' ', '_')
    assert.match(layout, new RegExp(`import \\{[^}]*\\b${loader}\\b[^}]*\\} from 'next/font/google'`))
    const load = fontLoads.find(([, , name]) => name === loader)
    assert.ok(load, `${family} font loader`)
    assert.match(load[3], new RegExp(`variable: '${variable}'`))
    assert.match(load[3], /subsets: \['latin'\]/)
    assert.match(load[3], /display: 'swap'/)
    const html = layout.match(/<html\b[^>]*>/)?.[0]
    assert.ok(html, 'Root html element')
    assert.match(html, /className=\{`/)
    assert.ok(html.includes('${' + load[1] + '.variable}'), `${family} variable on html`)
    assert.equal(tokens[stack], `var(${variable}), "${family}", ${fallback}`)
  }
  for (const [step, role] of Object.entries({ xs: 'control', sm: 'control', md: 'card', lg: 'card', xl: 'card', pill: 'pill' })) {
    const radius = borders.match(new RegExp(`\\b${role}: \\{ value: '([^']+)' \\}`))
    assert.ok(radius, role)
    assert.equal(tokens[`--radius-${step}`], radius[1], step)
  }
  const card = shadows.match(/\bcard: \{ value: '([^']+)' \}/)
  const overlay = shadows.match(/\boverlay: \{ value: '([^']+)' \}/)
  assert.ok(card)
  assert.ok(overlay)
  assert.equal(tokens['--shadow-sm'], card[1])
  assert.equal(tokens['--shadow-lg'], overlay[1].replace('{colors.hairline}', 'var(--shadow-color)'))
  assert.equal(tokens['--shadow-color'], 'var(--role-line)')
}
test(docs_layout_loads_the_two_families_of_the_explorer)
