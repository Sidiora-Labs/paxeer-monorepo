import { loader } from '@monaco-editor/react';
import React from 'react';

import type { Monaco } from './types';

import { EDITOR_ROOT } from './editorRoot';

interface AmdLoader {
  config(options: { paths: { vs: string } }): void;
  (modules: Array<string>, resolve: (editor: Monaco) => void, reject: () => void): void;
}

let pending: Promise<Monaco> | undefined;

// Load once across viewers. The React wrapper does not surface script errors to its parent.
function loadEditor() {
  return pending ??= new Promise<Monaco>((resolve, reject) => {
    window.MonacoEnvironment = { getWorkerUrl: () => `${ EDITOR_ROOT }/base/worker/workerMain.js` };
    const script = document.createElement('script');
    script.src = `${ EDITOR_ROOT }/loader.js`;
    script.onerror = reject;
    script.onload = () => {
      const amd = (window as unknown as { require?: AmdLoader }).require;
      if (!amd?.config) {
        reject();
        return;
      }
      amd.config({ paths: { vs: EDITOR_ROOT } });
      amd([ 'vs/editor/editor.main' ], resolve, reject);
    };
    document.body.append(script);
  });
}

export default function useEditorLoader() {
  const [ status, setStatus ] = React.useState<'loading' | 'ready' | 'failed'>('loading');

  React.useEffect(() => {
    let active = true;
    const timeout = window.setTimeout(() => setStatus('failed'), 10000);
    loadEditor().then((monaco) => {
      if (active) {
        loader.config({ monaco, paths: { vs: EDITOR_ROOT } });
        setStatus('ready');
      }
    }, () => {
      if (active) setStatus('failed');
    }).finally(() => window.clearTimeout(timeout));

    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, []);

  return status;
}
