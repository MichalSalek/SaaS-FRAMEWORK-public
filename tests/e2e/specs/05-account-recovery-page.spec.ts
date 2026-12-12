import { test, expect } from '@playwright/test';
import { dismissCookieBanner } from '../helpers/ui';

test.describe('account recovery: entry surface reachable from login', () => {
  test('the login help link opens sign-in for the closed account', async ({
    page,
  }) => {
    await page.goto('/user/login');

    await dismissCookieBanner(page);
    await page.getByRole('button', { name: 'Pomoc', exact: true }).click();
    await page.getByRole('link', { name: 'Przywróć zamknięte konto' }).click();

    await expect(page).toHaveURL(
      url =>
        url.pathname.replace(/\/$/, '') === '/user/login' &&
        url.searchParams.get('from')?.replace(/\/$/, '') === '/app/user/recover'
    );
    await expect(
      page.getByRole('heading', { name: 'Przywróć zamknięte konto' })
    ).toBeVisible();
    await expect(
      page.getByText(/adresu e-mail przypisanego do zamkniętego konta/i)
    ).toBeVisible();
  });
});
