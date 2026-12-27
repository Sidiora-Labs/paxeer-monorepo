import React from 'react';

export type Draft = { value: string; focused: boolean; start: number | null; end: number | null };
export const SearchDraft = React.createContext<React.RefObject<Draft | null> | null>(null);
