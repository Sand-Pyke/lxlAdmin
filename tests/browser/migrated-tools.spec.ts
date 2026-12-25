import { expect, test, type Page } from '@playwright/test';

async function enter(page: Page, path: string) {
  await page.goto(path);
  await page.getByLabel('管理员账号').fill('core');
  await page.getByLabel('密码', { exact: true }).fill('fixture-only');
  await page.getByRole('button', { name: '登录', exact: true }).click();
}

test('community moderation deletes replies from the independent management page', async ({
  page,
}) => {
  let reply = true;
  await page.route('**/api/admin/community/12', async (route) => {
    expect(route.request().method()).toBe('DELETE');
    reply = false;
    await route.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/admin/community?*', (route) =>
    route.fulfill({
      json: {
        posts: [
          {
            id: 11,
            content: '验收帖子',
            created_at: '2026-11-25T00:00:00Z',
            comments: reply
              ? [{ id: 12, content: '待移除回复', created_at: '2026-11-25T00:00:00Z' }]
              : [],
          },
        ],
        total: 1,
      },
    }),
  );
  await enter(page, '/community');
  await expect(page.getByText('验收帖子')).toBeVisible();
  await page.locator('button.ant-table-row-expand-icon').click();
  await page.getByRole('button', { name: '删除回复' }).click();
  await page.getByRole('button', { name: '确定', exact: true }).click();
  await expect(page.getByText('待移除回复')).toHaveCount(0);
  expect(reply).toBe(false);
});

test('video publishing sends chunks then completes the upload in the new workspace', async ({
  page,
}) => {
  let published = false;
  await page.route('**/api/admin/videos?page=*', (route) =>
    route.fulfill({
      json: {
        videos: published
          ? [
              {
                id: 1,
                title: '验收视频',
                size: 12,
                created_at: '2026-11-25T00:00:00Z',
                url: '/assets/videos/v123_abcd.mp4',
              },
            ]
          : [],
        hasMore: false,
      },
    }),
  );
  await page.route('**/api/admin/videos/upload/init', (route) =>
    route.fulfill({ json: { uploadId: 'fixture', chunkSize: 1024, chunkCount: 1 } }),
  );
  await page.route('**/api/admin/videos/upload/status?*', (route) =>
    route.fulfill({ json: { uploaded: [] } }),
  );
  await page.route('**/api/admin/videos/upload/chunk?*', (route) => {
    expect(route.request().method()).toBe('PUT');
    expect(route.request().postDataBuffer()?.length).toBe(12);
    return route.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/admin/videos/upload/complete', (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      uploadId: 'fixture',
      title: '验收视频',
    });
    published = true;
    return route.fulfill({ json: { job: { phase: 'done' } } });
  });
  await enter(page, '/videos');
  await page.getByRole('button', { name: '上传视频' }).click();
  await page.getByLabel('标题', { exact: true }).fill('验收视频');
  await page.locator('input[type=file]').setInputFiles({
    name: 'fixture.mp4',
    mimeType: 'video/mp4',
    buffer: Buffer.from('fixture-data'),
  });
  await page.getByRole('button', { name: '发布', exact: true }).click();
  await expect(page.getByRole('button', { name: '播放视频：验收视频' })).toBeVisible();
});
test('core forum review can import rules, preview, and inspect logs', async ({ page }) => {
  let added = false;
  await page.route('**/api/admin/community?*', (route) =>
    route.fulfill({ json: { posts: [], total: 0, pending: 0 } }),
  );
  await page.route('**/api/admin/community/rules*', async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      const data = req.postDataJSON();
      if (data.op === 'test')
        return route.fulfill({
          json: { result: { action: 'BLOCK', category: '其他', rule: '测试用词', text: '' } },
        });
      expect(data).toMatchObject({ op: 'save', action: 'BLOCK', phrases: '测试用词\n第二行' });
      added = true;
      return route.fulfill({ json: { msg: '已导入' } });
    }
    const url = new URL(req.url());
    const logs = url.searchParams.get('logs') === '1';
    const items = logs
      ? [
          {
            id: 1,
            category: '其他',
            action: 'BLOCK',
            scope: '楼中楼',
            userId: 5,
            rule: '测试用词',
            createdAt: '2026-12-25T08:00:00Z',
          },
        ]
      : added && url.searchParams.get('action') === 'filtered'
        ? [
            {
              id: 2,
              phrase: '测试用词',
              category: '其他',
              action: 'BLOCK',
              updatedAt: '2026-12-25T08:00:00Z',
            },
          ]
        : [];
    await route.fulfill({ json: { items, categories: ['其他'], total: items.length } });
  });
  await enter(page, '/community');
  await page.getByRole('button', { name: '内容审核' }).click();
  await page.getByText('新增 / 批量导入').click();
  await page.getByPlaceholder('每行一个词条').fill('测试用词\n第二行');
  await page.locator('.ant-modal .ant-btn-primary').click();
  await expect(page.getByText('测试用词', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '在线测试' }).click();
  await page.getByPlaceholder('输入一段待测试文字').fill('测试用词');
  await page.getByText('开始检测').click();
  await expect(page.getByText('命中 其他 · 测试用词')).toBeVisible();
  await page.getByRole('tab', { name: '审核记录' }).click();
  await expect(page.getByText('楼中楼', { exact: true })).toBeVisible();
});
