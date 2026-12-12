// UI/features/appointments/AppointmentShowMore.molecule.tsx
// "Pokaż późniejsze" / "Pokaż starsze" under a client's list. A failed read of the extra window is
// not silent: the lists stay as they are and a short error with a retry sits right above the button.

import { useTranslations } from 'next-intl';
import { ButtonAtom } from '../../components/Button/Button.atom';
import { ErrorStateMolecule } from '../../components/ErrorState/ErrorState.molecule';

export function AppointmentShowMoreMolecule({
  label,
  isLoading,
  isError,
  onMore,
  onRetry,
}: {
  label: string;
  isLoading: boolean;
  isError: boolean;
  onMore: () => void;
  onRetry: () => void;
}) {
  const t = useTranslations('appointments');
  const tButtons = useTranslations('buttons');
  if (isError && !isLoading) {
    return (
      <ErrorStateMolecule
        size='inline'
        message={t('moreLoadError')}
        retryLabel={tButtons('retry')}
        onRetry={onRetry}
      />
    );
  }
  return (
    <ButtonAtom
      variant='outlined'
      size='md'
      loading={isLoading}
      onClick={onMore}>
      {label}
    </ButtonAtom>
  );
}
