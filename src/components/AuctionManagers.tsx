import { useEffect, useState } from 'react';
import { App, Button, Popconfirm, Select, Space, Tag } from 'antd';
import { useMutation, useQuery } from '@tanstack/react-query';
import { params, post, request } from '../api/client';
import type { MatchBoard } from '../api/matches';
import type { UsersResponse } from '../api/types';

export default function AuctionManagers({
  board,
  refresh,
}: {
  board: MatchBoard;
  refresh: () => Promise<unknown>;
}) {
  const { message } = App.useApp();
  const [search, setSearch] = useState('');
  const [keyword, setKeyword] = useState('');
  const [userId, setUserId] = useState<number>();
  const managers = board.signs.filter((s) => s.main_pos === 'MANAGER');
  const limit = board.match.custom_team_count ?? 0;
  useEffect(() => {
    const timer = setTimeout(() => setKeyword(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const users = useQuery({
    queryKey: ['manager-users', keyword],
    enabled: !!keyword,
    queryFn: ({ signal }) =>
      request<UsersResponse>('/api/admin/users?' + params({ page: 0, pageSize: 20, keyword }), {
        signal,
      }),
  });
  const change = useMutation({
    mutationFn: (input: { action: 'appoint' | 'dismiss'; userId: number; signupId?: number }) =>
      post('/api/admin/auction/' + board.match.id, input),
    onSuccess: async () => {
      setUserId(undefined);
      setSearch('');
      await refresh();
      message.success('竞拍队长已更新');
    },
    onError: (error) => message.error(error.message),
  });
  const editable = board.match.status === 'CREATED' && !board.match.auction_locked;
  return (
    <Space direction="vertical">
      <strong>
        竞拍队长（{managers.length}/{limit}）
      </strong>
      <Space wrap>
        {managers.map((m) => (
          <Tag key={m.id} color={m.captain_team_ready ? 'green' : 'gold'}>
            {m.game_name || m.username} · {m.captain_team_ready ? '已建队' : '待设置队伍'}
            {editable && (
              <Popconfirm
                title="移除队长及其已建队伍？"
                onConfirm={() =>
                  change.mutate({ action: 'dismiss', userId: m.user_id, signupId: m.id })
                }
              >
                <Button disabled={change.isPending} type="link" size="small" danger>
                  移除
                </Button>
              </Popconfirm>
            )}
          </Tag>
        ))}
      </Space>
      {editable && managers.length < limit && (
        <Space wrap>
          <Select<number>
            style={{ width: 300 }}
            showSearch
            allowClear
            filterOption={false}
            placeholder="搜索用户名或游戏名"
            value={userId}
            onSearch={setSearch}
            onChange={setUserId}
            loading={users.isFetching}
            notFoundContent={users.isError ? '搜索失败' : keyword ? '未找到用户' : '请输入关键词'}
            options={users.data?.users.map((u) => ({
              value: u.id,
              label: (u.profile?.gameName || u.username) + ' · UID ' + u.id,
              disabled: board.signs.some((s) => s.user_id === u.id),
            }))}
          />
          <Button
            loading={change.isPending}
            disabled={!userId}
            onClick={() => userId && change.mutate({ action: 'appoint', userId })}
          >
            指定队长
          </Button>
        </Space>
      )}
      <small>队长不占选手席位，仅随队领取名次冠军币。锁定名单后不可调整。</small>
    </Space>
  );
}
