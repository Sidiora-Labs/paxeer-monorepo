import React from 'react';

// Keep recent arrivals in insertion order so a late lower height still counts.
const RECENT_LIMIT = 128;

export default function useNewBlockCount(list: string) {
  const [ newItemsCount, setNewItemsCount ] = React.useState(0);
  const recent = React.useRef<Array<number | string>>([]);

  React.useEffect(() => {
    recent.current = [];
  }, [ list ]);

  const countBlock = React.useCallback((key: number | string) => {
    if (recent.current.includes(key)) {
      return;
    }

    recent.current.push(key);
    if (recent.current.length > RECENT_LIMIT) {
      recent.current.shift();
    }
    setNewItemsCount(prev => prev + 1);
  }, []);

  return { newItemsCount, countBlock };
}
