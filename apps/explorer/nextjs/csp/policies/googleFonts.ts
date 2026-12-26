import type CspDev from 'csp-dev';

import config from 'configs/app';

export function googleFonts(): CspDev.DirectiveDescriptor {
  const fonts = config.UI.fonts;
  if (![ fonts.body, fonts.heading ].some((font) => font?.url?.startsWith('https://fonts.googleapis.com/'))) {
    return {};
  }

  return {
    'connect-src': [
      'fonts.gstatic.com',
    ],
    'style-src': [
      'fonts.googleapis.com',
    ],
    'font-src': [
      'fonts.gstatic.com',
      'fonts.googleapis.com',
    ],
  };
}
