import React from 'react';

import escapeRegExp from 'lib/escapeRegExp';

interface Props {
  text: string;
  searchTerm: string;
}

const HighlightedText = ({ text, searchTerm }: Props) => {
  if (!searchTerm) {
    return text;
  }

  const pattern = new RegExp(`(${ escapeRegExp(searchTerm) })`, 'gi');
  const parts = text.split(pattern);

  return parts.map((part, index) => index % 2 === 1 ? <mark key={ index }>{ part }</mark> : part);
};

export default HighlightedText;
