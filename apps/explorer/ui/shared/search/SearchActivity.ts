import React from 'react';

export const SearchActivityContext = React.createContext<((pending: boolean) => void) | null>(null);
