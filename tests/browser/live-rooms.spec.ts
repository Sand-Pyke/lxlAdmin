import { expect, test } from '@playwright/test';

test('core admins can search for a streamer, add a room and override its status', async ({ page }) => {
  test.setTimeout(75_000);
  const streamer = { id: 42, username: 'fixture-player', name: 'Fixture Streamer' };
  const rooms: {
    id: number;
    userId: number;
    name: string;
    url: string;
    mode: 'AUTO' | 'LIVE';
    live: boolean;
  }[] = [];
  await page.route('**/api/admin/live-rooms**', async (route) => {
    const request = route.request();
    const search = new URL(request.url()).searchParams.get('search');
    if (search !== null)
      return route.fulfill({ json: { users: search === 'fixture' ? [streamer] : [] } });
    if (request.method() === 'POST') {
      const { userId, url } = request.postDataJSON();
      expect(userId).toBe(streamer.id);
      rooms.push({ id: 1, userId, url, name: streamer.name, mode: 'AUTO', live: false });
      return route.fulfill({ json: { msg: '直播间已添加' } });
    }
    if (request.method() === 'PATCH') {
      expect(request.postDataJSON()).toEqual({ id: 1, mode: 'LIVE' });
      Object.assign(rooms[0], { mode: 'LIVE', live: true });
      return route.fulfill({ json: { msg: '直播间已更新' } });
    }
    return route.fulfill({ json: { rooms } });
  });
  await page.goto('/live-rooms', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('管理员账号').fill('core');
  await page.getByLabel('密码', { exact: true }).fill('fixture-only');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: '直播管理' })).toBeVisible();
  await page.getByRole('button', { name: '添加直播间' }).click();
  const form = page.getByRole('dialog');
  await form.getByRole('combobox', { name: '直播人' }).fill('fixture');
  await page.getByRole('option', { name: /Fixture Streamer/ }).click();
  await form.getByLabel('直播链接').fill('https://live.example/room');
  await form.getByRole('button', { name: '保存' }).click();
  const row = page.getByRole('row').filter({ hasText: 'Fixture Streamer' });
  await expect(row.getByRole('link', { name: '打开链接' })).toHaveAttribute('href', 'https://live.example/room');
  await expect(row.getByText('未开播')).toBeVisible();
  await row.getByRole('combobox').click();
  await page.getByRole('option', { name: '手动开播' }).click();
  await expect(row.getByText('直播中')).toBeVisible();
});
