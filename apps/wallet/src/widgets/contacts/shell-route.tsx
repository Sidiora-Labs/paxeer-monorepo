'use client';

/**
 * Shell part of this view directory. View tasks edit only this file. Contacts lives in the Settings sheet
 * (`?screen=settings&page=contacts`); this module provides its pages and `widgets/settings/shell-route.tsx` lists
 * them under the Settings sheet's pages. It registers no route (`?screen=contacts` is a legacy address normalised
 * to that page).
 */
import type { DesktopWidth, ShellRouteComponent } from '@/widgets/shell/registerShellRoute';
import type { DesktopForm } from '@/domains/shell';
import { ContactEditPage, ContactNewPage, ContactsShellPage } from './ContactsPage';
import './palette';

/** Every page of the contacts flow, for the Settings sheet to spread into its `pages`. */
export const contactsShellPages: Record<'contacts' | 'contacts/new' | 'contacts/edit/:id', ShellRouteComponent> = {
  contacts: ContactsShellPage,
  'contacts/new': ContactNewPage,
  'contacts/edit/:id': ContactEditPage,
};

/**
 * Desktop forms of the contacts pages, for the Settings registration to spread into its `desktop.pages`: the list
 * is the settings pane (the Settings default), add and edit open as dialogs of 420.
 */
export const contactsDesktopPages: Record<'contacts/new' | 'contacts/edit/:id', { form: DesktopForm; width: DesktopWidth }> = {
  'contacts/new': { form: 'dialog', width: 420 },
  'contacts/edit/:id': { form: 'dialog', width: 420 },
};

export { ContactsShellPage } from './ContactsPage';
