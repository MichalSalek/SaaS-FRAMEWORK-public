// UI/features/pairing/StylistRestoreClientDialog.molecule.tsx
// Confirmation before the stylist brings a removed / declined client back. The mutation lives in
// the section (it also owns the plan-limit dialog); this dialog only asks and reports the choice.
// Same pattern as StylistUnpairDialogMolecule. Stack: Base UI dialog.

import { useTranslations } from 'next-intl';
import { ArrowCounterClockwiseIcon } from '@phosphor-icons/react';
import { AppDialogAtom } from '../../primitives/AppDialog.atom';
import { ButtonAtom } from '../../components/Button/Button.atom';
import { TypographyAtom } from '../../components/Typography/Typography.atom';

type TPairing = ReturnType<typeof useTranslations<'pages.pairing'>>;

export function StylistRestoreClientDialogMolecule({
  clientName,
  t,
  open,
  isPending,
  onConfirm,
  onOpenChange,
}: {
  /** Display name already resolved by the row (anonymous fallback included). */
  clientName: string;
  t: TPairing;
  open: boolean;
  isPending: boolean;
  onConfirm: () => void;
  onOpenChange: (next: boolean) => void;
}) {
  const tButtons = useTranslations('buttons');

  return (
    <AppDialogAtom
      open={open}
      onOpenChange={next => {
        // No dismissal (ESC, swipe) while the restore is in flight.
        if (!next && !isPending) {
          onOpenChange(false);
        }
      }}
      disablePointerDismissal={isPending}>
      <AppDialogAtom.Content
        title={t('restoreClientDialogTitle')}
        closeDisabled={isPending}>
        <AppDialogAtom.Body>
          <TypographyAtom variant='body2'>
            {t('restoreClientDialogBody', { name: clientName })}
          </TypographyAtom>
        </AppDialogAtom.Body>
        <AppDialogAtom.Actions>
          <ButtonAtom
            variant='text'
            size='md'
            onClick={() => onOpenChange(false)}
            disabled={isPending}>
            {tButtons('cancel')}
          </ButtonAtom>
          <ButtonAtom
            variant='primary'
            size='md'
            icon={<ArrowCounterClockwiseIcon size={16} weight='regular' />}
            onClick={onConfirm}
            aria-busy={isPending}
            disabled={isPending}>
            {t('restoreClientButton')}
          </ButtonAtom>
        </AppDialogAtom.Actions>
      </AppDialogAtom.Content>
    </AppDialogAtom>
  );
}
