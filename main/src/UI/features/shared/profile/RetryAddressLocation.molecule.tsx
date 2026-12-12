import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { CountryCode } from '@kernel/domain/localization/country.config';
import { useQueryClient } from '@tanstack/react-query';
import { updateStylistProfile_IO } from '../../../../domain/account/accountIO.possibilities.api';
import { ButtonAtom } from '../../../components/Button/Button.atom';
import { TypographyAtom } from '../../../components/Typography/Typography.atom';
import { invalidateStylistProfileCaches } from './invalidate-stylist-profile.helper';

/** Both profile editors write the same owner address; the stylist response includes its point. */
export function RetryAddressLocationMolecule({
  city,
  street,
  country,
  disabled,
}: {
  city: string;
  street: string;
  country: CountryCode | '';
  disabled: boolean;
}) {
  const t = useTranslations('account.profile');
  const cache = useQueryClient();
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<'found' | 'missing' | 'error' | null>(
    null
  );
  const current = JSON.stringify([city, street, country]);
  const currentRef = useRef(current);
  currentRef.current = current;
  useEffect(() => {
    setStatus(null);
  }, [current]);

  const retry = async () => {
    const sent = current;
    setPending(true);
    setStatus(null);
    try {
      const result = await updateStylistProfile_IO(
        {
          location: {
            address_city: city.trim(),
            address_street: street.trim() || null,
            address_country: country || null,
          },
        },
        { successFeedback: 'screen' }
      );
      invalidateStylistProfileCaches(cache);
      if (currentRef.current === sent) {
        setStatus(
          result.latitude !== null && result.longitude !== null
            ? 'found'
            : 'missing'
        );
      }
    } catch {
      if (currentRef.current === sent) {
        setStatus('error');
      }
    } finally {
      setPending(false);
    }
  };
  if (!city.trim() || !country) {
    return null;
  }
  return (
    <div>
      {status !== 'found' && (
        <ButtonAtom
          variant='outlined'
          size='sm'
          loading={pending}
          disabled={disabled || !city.trim() || !country}
          onClick={() => void retry()}>
          {t('locationRetry')}
        </ButtonAtom>
      )}
      {status && (
        <TypographyAtom variant='body2' role='status'>
          {t(
            status === 'found'
              ? 'locationFound'
              : status === 'missing'
                ? 'locationNotFound'
                : 'locationRetryFailed'
          )}
        </TypographyAtom>
      )}
    </div>
  );
}
