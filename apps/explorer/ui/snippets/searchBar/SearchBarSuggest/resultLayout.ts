import type { SystemStyleObject } from '@chakra-ui/react';

import breakpoints from 'toolkit/theme/foundations/breakpoints';

const resultQuery = `@container search-results (min-width: ${ breakpoints.sm })` as const;

export const resultLayout: SystemStyleObject = {
  gridTemplateColumns: 'minmax(0, 1fr)',
  alignItems: 'center',
  minWidth: 0,
  '& > *': { minWidth: 0 },
};

resultLayout[resultQuery] = {
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  '& > :nth-child(n + 3)': { gridColumn: '2', textAlign: 'end' },
};

// A registry name is never cut: its column grows past the half when the name needs it.
export const registryResultLayout: SystemStyleObject = { ...resultLayout };

registryResultLayout[resultQuery] = {
  gridTemplateColumns: 'minmax(max-content, 1fr) minmax(0, 1fr)',
};
