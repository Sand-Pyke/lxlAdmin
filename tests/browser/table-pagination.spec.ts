import { expect, test } from '@playwright/test';

const modules = [
  {
    path: '/matches',
    api: '/api/match/list',
    field: 'match_list',
    firstPage: 0,
    row: { status: 'CREATED', bo: 'BO3' },
  },
  {
    path: '/seasons',
    api: '/api/admin/season/list',
    field: 'seasons',
    row: { status: 'DRAFTING' },
  },
  {
    path: '/signups',
    api: '/api/admin/sign/list',
    field: 'signup_list',
    row: { source: 'match', main_pos: 'TOP' },
  },
  {
    path: '/markets',
    api: '/api/admin/markets',
    field: 'markets',
    firstPage: 1,
    row: { status: 'OPEN', outcomes: [], bettingCloseAt: '2028-01-01T00:00:00Z' },
  },
  {
    path: '/shop',
    api: '/api/admin/shop',
    field: 'items',
    row: { category: 'AVATAR_FRAME', price: 10, enabled: true },
  },
  {
    path: '/community',
    api: '/api/admin/community',
    field: 'posts',
    firstPage: 0,
    row: { comments: [], created_at: '2026-11-30T00:00:00Z' },
  },
] as const;

test('paginated table pages keep both page controls in a short mobile viewport', async ({
  page,
  request,
}) => {
  await request.get('/api/__test/reset');
  await page.setViewportSize({ width: 390, height: 640 });
  await page.goto('/matches', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('管理员账号').fill('core');
  await page.getByLabel('密码', { exact: true }).fill('fixture-only');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.locator('.table-card')).toBeVisible();

  for (const module of modules) {
    await test.step(module.path, async () => {
      await page.route(
        (url) => url.pathname === module.api,
        async (route) => {
          const firstPage = 'firstPage' in module ? module.firstPage : null;
          const pageNumber = Number(new URL(route.request().url()).searchParams.get('page'));
          const rows = Array.from({ length: 12 }, (_, index) => {
            const name = `分页用例 ${index + 1}`;
            return {
              ...module.row,
              id: index + 1,
              sign_id: index + 1,
              name,
              username: name,
              content: name,
              ...(module.path === '/markets' ? { source: { name, kind: 'REGULAR' } } : {}),
            };
          });
          const start = firstPage === null ? 0 : (pageNumber - firstPage) * 10;
          await route.fulfill({
            json: {
              [module.field]: firstPage === null ? rows : rows.slice(start, start + 10),
              page: pageNumber,
              pageSize: 10,
              total: 12,
              regular: [],
              season: [],
            },
          });
        },
      );
      await page.goto(module.path, { waitUntil: 'domcontentloaded' });
      const table = page.locator('.table-card');
      const next = table.getByRole('button', { name: '下一页', exact: true });
      const previous = table.getByRole('button', { name: '上一页', exact: true });
      await expect(table.getByRole('row', { name: /分页用例 1(?:\s|$)/ })).toBeVisible();
      await expect(next).toBeInViewport({ ratio: 1 });
      await next.click();
      await expect(table.getByRole('row', { name: /分页用例 11(?:\s|$)/ })).toBeInViewport();
      await expect(previous).toBeInViewport({ ratio: 1 });
      await previous.click();
      await expect(table.getByRole('row', { name: /分页用例 1(?:\s|$)/ })).toBeInViewport();
    });
  }
});
