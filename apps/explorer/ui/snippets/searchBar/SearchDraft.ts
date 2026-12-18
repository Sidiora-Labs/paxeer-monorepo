import React from 'react';

export type Draft = { value: string; focused: boolean };
export const SearchDraft = React.createContext<React.RefObject<Draft | null> | null>(null);
