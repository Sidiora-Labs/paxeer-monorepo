import { encode } from 'next/dist/compiled/punycode';

export function isPaxName(name: string) {
  return name.toLowerCase().endsWith('.pax');
}

function displayLabel(label: string) {
  if (/^[a-z0-9-]+$/.test(label)) {
    return label;
  }

  // Encode the original code points without URL/IDNA mappings. Brackets
  // distinguish an encoded label from a literal, registrable xn-- label.
  if (/^[a-z0-9\u0080-\u{10ffff}-]+$/u.test(label)) {
    try {
      return '[xn--' + encode(label) + ']';
    } catch { /* Fall back on integer overflow. */ }
  }

  return '[' + Array.from(label, char => 'U+' + char.codePointAt(0)?.toString(16).toUpperCase().padStart(4, '0')).join(' ') + ']';
}

export function displayName(name: string) {
  return isPaxName(name) ? name.split('.').map(displayLabel).join('.') : name;
}

export function displayMatch(name: string, term: string) {
  if (!term || !isPaxName(name) || term.includes('.')) {
    return displayName(term);
  }
  // A fragment of an encoded label has no separate spelling on screen.
  const query = term.toLowerCase();
  const label = name.split('.').find(part => part.toLowerCase().includes(query));
  const encoded = label && displayLabel(label);
  return encoded && encoded !== label ? encoded : term;
}

// Text-only contexts such as document titles cannot contain a bdi element.
export function isolatedName(name: string) {
  return isPaxName(name) ? '\u2066' + displayName(name) + '\u2069' : name;
}
