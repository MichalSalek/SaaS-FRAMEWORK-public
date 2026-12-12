import { expect, test } from '@playwright/test';
import { dismissCookieBanner } from '../helpers/ui';

// The email form is served by PREVIEW and PRODUCTION. DEVELOPMENT has Quick Login.
for (const viewport of [
  { width: 375, height: 667 },
  { width: 1280, height: 800 },
]) {
  test(`Rejestracja pokazuje pole e-mail i pomoc przy szerokości ${viewport.width} px`, async ({
    page,
    context,
    baseURL,
  }) => {
    await page.setViewportSize(viewport);
    await context.addCookies([
      { name: 'nf_internal', value: '1', url: new URL('/', baseURL).href },
    ]);
    await page.goto('/user/login/?intent=register&role=stylist');
    await dismissCookieBanner(page);
    await expect(
      page.getByRole('heading', { name: 'Załóż konto', exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole('textbox', { name: 'E-mail', exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Kontynuuj', exact: true })
    ).toBeVisible();
    await expect(
      page.getByText(
        /Konto klientki jest bezpłatne|konto powstaje po|do 5 zdjęć/
      )
    ).toHaveCount(0);
    const help = page.getByRole('button', { name: 'Pomoc', exact: true });
    await expect(help).toHaveAttribute('aria-expanded', 'false');
    await help.scrollIntoViewIfNeeded();
    const before = await help.boundingBox();
    if (!before) throw new Error('Brak geometrii przycisku Pomoc');
    await page.mouse.move(
      before.x + before.width / 2,
      before.y + before.height / 2
    );
    await page.mouse.down();
    const held = await help.boundingBox();
    await page.mouse.up();
    expect(held?.x).toBeCloseTo(before.x);
    expect(held?.width).toBeCloseTo(before.width);
    await expect(help).toHaveAttribute('aria-expanded', 'true');
    await help.click();
    await help.click();
    await expect(
      page.getByRole('link', { name: 'Przywróć zamknięte konto' })
    ).toBeVisible();
  });
}
