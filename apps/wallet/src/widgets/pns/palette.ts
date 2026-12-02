/** Command palette items of the names flow (desktop); the Names page itself is a built-in item. */
import { registerPaletteItems } from '@/widgets/shell/desktop/palette/registry';
import { handPnsQuery } from './handoff';

registerPaletteItems('pns', [
  {
    id: 'names-register',
    group: 'actions',
    title: 'Register a name',
    hint: 'Find a free .pax name',
    keywords: ['register', 'name', 'domain', '.pax', 'pns', 'search'],
    run: (shell) => {
      handPnsQuery('', true, 'register');
      shell.push({ name: 'pns' });
    },
  },
  {
    id: 'names-mine',
    group: 'actions',
    title: 'My names',
    hint: 'The names of this account',
    keywords: ['names', 'domains', 'primary name', 'renew', 'transfer'],
    run: (shell) => {
      handPnsQuery('', false, 'mynames');
      shell.push({ name: 'pns' });
    },
  },
]);
