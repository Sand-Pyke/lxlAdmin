import { expect, test } from '@playwright/test';

test('core admin uploads and removes homepage music', async ({ page }) => {
  test.setTimeout(75000);
  const tracks = [{ id: 1, title: '极光序曲', filename: 'aurora.wav', bundled: true }];
  await page.route('**/api/admin/home-music**', async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      expect(req.postDataBuffer()?.toString()).toContain('track.wav');
      tracks.push({ id: 2, title: 'track', filename: 'test.wav', bundled: false });
    }
    if (req.method() === 'DELETE') {
      expect(new URL(req.url()).searchParams.get('id')).toBe('2');
      tracks.pop();
    }
    await route.fulfill({ json: { ok: true, tracks } });
  });
  await page.goto('/music', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('管理员账号').fill('core');
  await page.getByLabel('密码', { exact: true }).fill('fixture-only');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: '音乐管理' })).toBeVisible();
  await expect(page.getByText('极光序曲')).toBeVisible();
  await page
    .locator('input[type=file]')
    .setInputFiles({
      name: 'track.wav',
      mimeType: 'audio/wav',
      buffer: Buffer.from('RIFF0000WAVE'),
    });
  const row = page.getByRole('row').filter({ hasText: 'track' });
  await row.getByRole('button').click();
  await page
    .locator('.ant-popconfirm')
    .getByRole('button', { name: /删\s*除/ })
    .click();
  await expect(row).toHaveCount(0);
  await expect(page.getByText('极光序曲')).toBeVisible();
});
