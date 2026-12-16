import React from 'react';

import type { HotContractsInterval } from 'types/api/contracts';

import { ScanSectionTabs } from 'ui/shared/scan';

import { INTERVAL_ITEMS } from './utils';

interface Props {
  interval: HotContractsInterval;
  onIntervalChange: (newInterval: HotContractsInterval) => void;
  isLoading?: boolean;
}

const HotContractsIntervalSelect = ({ interval, onIntervalChange, isLoading }: Props) => {
  const handleChange = React.useCallback((value: string) => {
    onIntervalChange(value as HotContractsInterval);
  }, [ onIntervalChange ]);

  return (
    <ScanSectionTabs
      items={ INTERVAL_ITEMS.map(({ id, labelFull }) => ({ id, title: labelFull, disabled: isLoading })) }
      value={ interval }
      onValueChange={ handleChange }
    />
  );
};

export default React.memo(HotContractsIntervalSelect);
