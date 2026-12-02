/**
 * Default English words of the overlay kit, in one place. A later change moves them into the wording
 * catalogue; until then a caller passes its own through `labels`.
 */
export interface DialogLabels {
  discardTitle?: string;
  discard?: string;
  keepEditing?: string;
  back?: string;
  close?: string;
}

export const DIALOG_LABELS: Required<DialogLabels> = {
  discardTitle: 'Discard changes?',
  discard: 'Discard',
  keepEditing: 'Keep editing',
  back: 'Back',
  close: 'Close',
};
