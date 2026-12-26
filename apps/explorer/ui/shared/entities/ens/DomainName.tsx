import React from 'react';

import { displayMatch, displayName } from 'lib/search/displayName';
import HighlightedText from 'ui/shared/search/HighlightedText';

interface Props {
  name: string;
  highlight?: string;
}

export default function DomainName({ name, highlight }: Props) {
  return (
    <bdi dir="ltr">
      <HighlightedText text={ displayName(name) } searchTerm={ highlight ? displayMatch(name, highlight) : '' }/>
    </bdi>
  );
}
