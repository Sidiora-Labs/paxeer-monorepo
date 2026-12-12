import type { ErrorObject } from 'ajv/dist/2020.js';

export function errorsText(errors: ReadonlyArray<ErrorObject> | null | undefined): string {
  return (errors ?? []).map(error => `data${error.instancePath} ${error.message ?? error.keyword}`).join(', ');
}
