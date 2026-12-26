import config from 'configs/app';

import { dependencies } from '../../../package.json';

const version = dependencies['monaco-runtime'].split('@').pop();

export const EDITOR_ROOT = `${ config.app.basePath }/static/monaco/${ version }/vs`;
