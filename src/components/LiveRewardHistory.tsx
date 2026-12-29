import { useState } from 'react';
import { Button, Card, DatePicker, Input, Select, Space, Table, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { request } from '../api/client';
import { QueryError } from './shared';

type Reward = {
  id: number;
  userId: number;
  username: string | null;
  name: string;
  source: 'REGULAR' | 'SEASON' | null;
  matchId: number | null;
  note: string;
  amount: number;
  createdAt: string;
};
type History = {
  records: Reward[];
  total: number;
  people: number;
  amount: number;
  pageSize: number;
};

const sources = { REGULAR: '常规赛', SEASON: '战队赛' };
const beijingTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  dateStyle: 'medium',
  timeStyle: 'medium',
  hour12: false,
});

export default function LiveRewardHistory({ active }: { active: boolean }) {
  const [filter, setFilter] = useState({ search: '', source: '', start: '', end: '' });
  const [page, setPage] = useState(1);
  function update(values: Partial<typeof filter>) {
    setFilter((prev) => ({ ...prev, ...values }));
    setPage(1);
  }
  const history = useQuery({
    queryKey: ['live-rewards', filter, page],
    enabled: active,
    queryFn: ({ signal }) => {
      const query = new URLSearchParams({ ...filter, page: String(page) });
      return request<History>(`/api/admin/live-rooms/rewards?${query}`, { signal });
    },
    refetchInterval: 30000,
  });
  const { data } = history;
  return (
    <Card>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input.Search
          aria-label="搜索直播奖励"
          placeholder="主播、游戏 ID、UID 或赛事名称"
          allowClear
          maxLength={100}
          style={{ width: 290, maxWidth: '100%' }}
          onSearch={(value) => update({ search: value.trim() })}
        />
        <Select
          aria-label="奖励赛事类型"
          value={filter.source}
          style={{ width: 130 }}
          options={[
            { value: '', label: '全部赛事' },
            ...Object.entries(sources).map(([value, label]) => ({ value, label })),
          ]}
          onChange={(source) => update({ source })}
        />
        <DatePicker.RangePicker
          format="YYYY-MM-DD"
          placeholder={['发放开始日期', '发放结束日期']}
          onChange={(_, [start, end]) => update({ start, end })}
        />
        <Button loading={history.isFetching} onClick={() => void history.refetch()}>
          刷新记录
        </Button>
      </Space>
      {history.error && <QueryError error={history.error} retry={history.refetch} />}
      {data && (
        <Typography.Paragraph type="secondary">
          共 {data.total} 笔，{data.people} 位主播，合计发放{' '}
          <Typography.Text strong>{data.amount.toLocaleString('zh-CN')} 冠军币</Typography.Text>
        </Typography.Paragraph>
      )}
      <Table<Reward>
        rowKey="id"
        loading={history.isPending}
        dataSource={data?.records ?? []}
        scroll={{ x: 810 }}
        locale={{ emptyText: '暂无符合条件的直播奖励记录' }}
        pagination={{
          current: page,
          total: data?.total ?? 0,
          pageSize: data?.pageSize ?? 10,
          showSizeChanger: false,
          hideOnSinglePage: true,
          onChange: setPage,
        }}
        columns={[
          {
            title: '发放时间（北京时间）',
            dataIndex: 'createdAt',
            width: 200,
            render: (value: string) => beijingTime.format(new Date(value)),
          },
          {
            title: '主播',
            render: (_, row) => (
              <div>
                {row.name}
                <br />
                <Typography.Text type="secondary">
                  {row.username && row.username !== row.name ? row.username + ' · ' : ''}UID{' '}
                  {row.userId}
                </Typography.Text>
              </div>
            ),
          },
          {
            title: '赛事',
            render: (_, row) => (
              <div>
                {row.source && (
                  <Tag>
                    {sources[row.source]} #{row.matchId}
                  </Tag>
                )}
                {row.note.replace(/^直播奖励 · /, '') || '直播奖励'}
              </div>
            ),
          },
          {
            title: '冠军币',
            dataIndex: 'amount',
            align: 'right',
            render: (amount: number) => (
              <Typography.Text type="success" strong>
                {amount > 0 ? '+' : ''}
                {amount}
              </Typography.Text>
            ),
          },
          { title: '流水号', dataIndex: 'id', align: 'right' },
        ]}
      />
    </Card>
  );
}
