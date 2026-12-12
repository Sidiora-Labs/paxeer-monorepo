import type { ValidateFunction } from 'ajv/dist/2020.js';
export declare const operationValidators: Readonly<Record<string, ValidateFunction>>;
export declare const operationDefinitions: Partial<typeof import('./operations.gen.js').operationDefinitions>;
