// Pass the complete transaction hash so the link and copy action retain it.
import React from 'react';

import TxEntity, { type EntityProps } from 'ui/shared/entities/tx/TxEntity';

export default function HashCell(props: EntityProps) {
  return <TxEntity noIcon truncation="constant" { ...props }/>;
}
