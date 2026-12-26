import config from 'configs/app';

export const SEARCH_PLACEHOLDER = 'Search by Address / Txn Hash / Block / Token';
export const SEARCH_LABEL = config.features.assistant.isEnabled ? 'Search or ask' : SEARCH_PLACEHOLDER;
export const SEARCH_PROMPT = config.features.assistant.isEnabled ? 'Search or ask…' : SEARCH_PLACEHOLDER;
