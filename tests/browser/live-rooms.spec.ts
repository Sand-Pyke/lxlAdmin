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
    if (new URL(request.url()).pathname.endsWith('/rewards'))
      return route.fulfill({ json: { records: [], total: 0, people: 0, amount: 0, pageSize: 10 } });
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

test('reward history shows paid amounts, Beijing time and filtered pages', async ({ page }) => {
  test.setTimeout(90_000);
  await page.route('**/api/admin/live-rooms', (route) => route.fulfill({ json: { rooms: [] } }));
  await page.route('**/api/admin/live-rooms/rewards?*', async (route) => {
    const query = new URL(route.request().url()).searchParams;
    const filtered = query.get('search') === '42';
    const second = query.get('page') === '2';
    const row = {
      id: 123, userId: 42, username: 'streamer', name: '主播甲', amount: 150,
      createdAt: '2026-12-14T16:15:21Z', source: 'SEASON', matchId: 18,
      note: '直播奖励 · 冬季赛 · 第 2 轮',
    };
    await route.fulfill({ json: {
      pageSize: 1, total: filtered ? 1 : 2, amount: filtered ? 150 : 350, people: filtered ? 1 : 2,
      records: [second ? { ...row, id: 122, name: '主播乙', userId: 43, amount: 200 } : row],
    } });
  });
  await page.goto('/live-rooms');
  await page.getByLabel('管理员账号').fill('core');
  await page.getByLabel('密码', { exact: true }).fill('fixture-only');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  const roomsTab = page.getByRole('tab', { name: '直播间列表' });
  const rewardsTab = page.getByRole('tab', { name: '直播奖励记录' });
  await expect(roomsTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('搜索直播奖励')).toBeHidden();
  await rewardsTab.click();
  await expect(page.getByRole('button', { name: '添加直播间' })).toBeHidden();
  await expect(page.getByText('350 冠军币')).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: '主播甲' });
  await expect(row).toContainText('00:15:21');
  await expect(row).toContainText('战队赛 #18');
  await expect(row).toContainText('冬季赛 · 第 2 轮');
  await expect(row).toContainText('+150');
  await page.locator('.ant-pagination-item-2').click();
  await expect(page.getByRole('row').filter({ hasText: '主播乙' })).toContainText('UID 43');
  await roomsTab.click();
  await expect(page.getByRole('button', { name: '添加直播间' })).toBeVisible();
  await rewardsTab.click();
  await expect(page.getByRole('row').filter({ hasText: '主播乙' })).toBeVisible();
  await page.getByLabel('搜索直播奖励').fill('42');
  await page.getByLabel('搜索直播奖励').press('Enter');
  await expect(page.getByText('150 冠军币')).toBeVisible();
  await roomsTab.click();
  await rewardsTab.click();
  await expect(page.getByLabel('搜索直播奖励')).toHaveValue('42');
  await expect(row).toBeVisible();
});
