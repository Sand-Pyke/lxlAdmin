import ForumRules from './ForumRules';
import { useState } from 'react';
import { App, Button, Card, Popconfirm, Space, Table, Input, Image, Tag, Checkbox } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { params, request } from '../api/client';
import { dateText, QueryError, Refresh, tableScrollY } from '../components/shared';

type Item = {
  id: number;
  title: string;
  content: string;
  created_at: string;
  author: string;
  images: string[];
  reports: string[];
  floorNo: number;
  nested: boolean;
  canMute: boolean;
  muted: boolean;
  pinned: boolean;
  locked: boolean;
  featured: boolean;
};
type Post = Item & { comments: Item[] };
type Operation = { id: number; action: string; enabled?: boolean };

export default function Community() {
  const [page, setPage] = useState(1),
    [q, search] = useState(''),
    [reports, filter] = useState(false);
  const { message } = App.useApp();
  const client = useQueryClient();
  const posts = useQuery({
    queryKey: ['community-posts', page, q, reports],
    queryFn: ({ signal }) =>
      request<{ posts: Post[]; total: number; pending: number }>(
        '/api/admin/community?' +
          params({ page: page - 1, pageSize: 10, q, reports: reports ? 1 : 0 }),
        { signal },
      ),
  });
  const op = useMutation({
    mutationFn: (body: Operation) =>
      body.action === 'delete'
        ? request('/api/admin/community/' + body.id, { method: 'DELETE' })
        : request('/api/admin/community', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }),
    onSuccess: async () => {
      void message.success('已处理');
      await client.invalidateQueries({ queryKey: ['community-posts'] });
    },
    onError: (e) => void message.error(e.message),
  });
  function content(item: Item) {
    return (
      <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        <strong>{item.title}</strong>
        <div>
          {item.author} {item.floorNo > 1 && item.floorNo + '楼'} {item.nested && '楼中楼'}
        </div>
        {item.content}
        <div>
          <Image.PreviewGroup>
            {item.images?.map((n) => (
              <Image width={68} key={n} src={'/assets/forum/' + n} />
            ))}
          </Image.PreviewGroup>
        </div>
        {item.reports?.map((r, i) => (
          <div key={i}>
            <Tag color="red">举报</Tag>
            {r}
          </div>
        ))}
      </div>
    );
  }
  function tools(item: Item, root = false) {
    const id = item.id;
    const perform = (action: string, enabled?: boolean) =>
      op.mutateAsync({ id, action, enabled }).catch(() => undefined);
    return (
      <Space wrap size={2}>
        {root &&
          (['pinned', 'featured', 'locked'] as const).map((k, i) => (
            <Button
              key={k}
              size="small"
              type={item[k] ? 'primary' : 'default'}
              disabled={op.isPending}
              onClick={() => perform(k, !item[k])}
            >
              {item[k] ? '取消' : ''}
              {['置顶', '精华', '锁帖'][i]}
            </Button>
          ))}
        {!!item.reports?.length && (
          <Button size="small" onClick={() => perform('resolve')}>
            标记已处理
          </Button>
        )}
        {item.canMute && (
          <Popconfirm
            title={item.muted ? '解除该作者的论坛禁言？' : '禁止该作者在论坛发言 24 小时？'}
            onConfirm={() => perform(item.muted ? 'unmute' : 'mute')}
          >
            <Button type="link" size="small">
              {item.muted ? '解除禁言' : '禁言 24h'}
            </Button>
          </Popconfirm>
        )}
        <Popconfirm
          title={root ? '删除帖子及其回复？' : '删除该回复及其楼中楼？'}
          onConfirm={() => perform('delete')}
        >
          <Button type="link" size="small" danger disabled={op.isPending}>
            删除{root ? '帖子' : '回复'}
          </Button>
        </Popconfirm>
      </Space>
    );
  }
  return (
    <div className="table-page">
      <QueryError error={posts.error} retry={posts.refetch} />
      <Card className="content-card table-card">
        <div className="table-toolbar">
          <Space wrap>
            <ForumRules />
            <Input.Search
              allowClear
              placeholder="搜索帖子和回复"
              onSearch={(v) => {
                search(v);
                setPage(1);
              }}
            />
            <Checkbox
              checked={reports}
              onChange={(e) => {
                filter(e.target.checked);
                setPage(1);
              }}
            >
              仅看待处理举报（{posts.data?.pending ?? 0}）
            </Checkbox>
            <Refresh run={posts.refetch} loading={posts.isFetching} />
          </Space>
        </div>
        <Table<Post>
          rowKey="id"
          dataSource={posts.data?.posts}
          loading={posts.isPending}
          scroll={{ x: 800, y: tableScrollY }}
          pagination={{
            current: page,
            pageSize: 10,
            showSizeChanger: false,
            total: posts.data?.total,
            onChange: setPage,
          }}
          expandable={{
            rowExpandable: (p) => p.comments.length > 0,
            expandedRowRender: (p) => (
              <Space orientation="vertical" style={{ width: '100%' }}>
                {p.comments.map((c) => (
                  <div key={c.id}>
                    {content(c)}
                    {dateText(c.created_at)} {tools(c)}
                  </div>
                ))}
              </Space>
            ),
          }}
          columns={[
            { title: '帖子', render: (_, p) => content(p) },
            {
              title: '回复',
              width: 90,
              render: (_, p) => (
                <>
                  {p.comments.length}
                  {p.comments.some((c) => c.reports?.length) && <Tag color="red">有举报</Tag>}
                </>
              ),
            },
            { title: '发布时间', width: 165, dataIndex: 'created_at', render: dateText },
            { title: '操作', width: 240, render: (_, p) => tools(p, true) },
          ]}
        />
      </Card>
    </div>
  );
}
