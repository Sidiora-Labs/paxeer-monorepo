'use client';

/** Shell registration of this view directory. View tasks edit only this file. */
import { registerShellRoute } from '@/widgets/shell/registerShellRoute';
import { AmountStep } from './steps/AmountStep';
import { RecipientStep } from './steps/RecipientStep';
import { ResultStep } from './steps/ResultStep';
import { ReviewStep } from './steps/ReviewStep';
import { TokenStep } from './steps/TokenStep';
import './palette';

registerShellRoute({
  screen: 'send',
  kind: 'sheet',
  parent: 'portfolio',
  component: TokenStep,
  pages: {
    to: RecipientStep,
    'to/amount': AmountStep,
    'to/amount/review': ReviewStep,
    result: ResultStep,
  },
  dirtyAware: true,
  /* Desktop: a 480 form card on a page; its review is a 420 alertdialog over the form. */
  desktop: {
    layout: 'form',
    form: 'page',
    width: 480,
    pages: { 'to/amount/review': { form: 'alertdialog', width: 420 } },
  },
});
