import { useState } from 'react';
import { Alert, App, Button, Input, Modal, Segmented, Select, Space, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { post, request } from '../api/client';
import type { MatchBoard } from '../api/matches';
import { USER_RANKS } from '../api/user-actions';
import { QueryError } from './shared';

type Group = { name: string; minSignupRank: string; maxSignupRank: string };
type Candidate = Group & {
  id: number;
  bo: string;
  date: string | null;
  _count: { signups: number };
};
type Preview = { token: string; groups: (Group & { formal: number; waitlisted: number })[] };
const ranks = USER_RANKS.filter((r) => r && r !== '未定段');
function range(g: Group) {
  if (!g.minSignupRank && !g.maxSignupRank) return '不限段位';
  return (g.minSignupRank || '黑铁') + ' 至 ' + (g.maxSignupRank || '王者');
}

export default function MatchRegroup({
  match,
  canMerge,
  onClose,
}: {
  match: MatchBoard['match'];
  canMerge: boolean;
  onClose: (saved: boolean) => void;
}) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const { message, modal } = App.useApp();
  const path = '/api/admin/match/regroup/' + match.id;
  const options = ranks
    .slice(0, -1)
    .flatMap((value, i) =>
      (match.max_signup_rank && i < ranks.indexOf(match.max_signup_rank)) ||
      (match.min_signup_rank && i >= ranks.indexOf(match.min_signup_rank))
        ? []
        : [{ value, label: `低段组最高 ${ranks[i + 1]}　/　高段组最低 ${value}` }],
    );
  const [mode, setMode] = useState<'split' | 'merge'>(
    !options.length && canMerge ? 'merge' : 'split',
  );
  const merge = mode === 'merge';
  const [highRank, setHighRank] = useState(
    options.find((o) => o.value === '钻石+')?.value ?? options[0]?.value,
  );
  const [otherId, setOtherId] = useState<number>();
  const [name, setName] = useState(match.name);
  const [secondName, setSecondName] = useState(match.name.slice(0, 94) + ' · 高段组');
  const [preview, setPreview] = useState<Preview>();
  const candidates = useQuery({
    queryKey: ['regroup-matches', match.id],
    enabled: merge,
    queryFn: ({ signal }) => request<{ matches: Candidate[] }>(path, { signal }),
    staleTime: 0,
  });
  const action = useMutation({
    retry: false,
    mutationFn: async () => {
      const params = merge ? { mode, name, otherId } : { mode, name, secondName, highRank };
      if (!preview) {
        setPreview(await post<Preview>(path, params));
        return;
      }
      const result = await post<{ msg: string; newId: number | null }>(path, {
        ...params,
        token: preview.token,
      });
      for (const key of ['match-board', 'matches', 'draft-board', 'regroup-matches'])
        void client.invalidateQueries({ queryKey: [key] });
      onClose(true);
      if (result.newId)
        modal.confirm({
          title: result.msg,
          content: `已新建高段组「${secondName}」`,
          okText: '查看高段组',
          cancelText: '留在低段组',
          onOk: () => navigate(`/matches/${result.newId}`),
        });
      else void message.success(result.msg);
    },
    onError: (error) => {
      setPreview(undefined);
      void message.error(error.message);
    },
  });
  const locked = !!preview || action.isPending;
  const other = candidates.data?.matches.find((m) => m.id === otherId);
  return (
    <Modal
      title="调整常规赛分组"
      open
      maskClosable={false}
      closable={!action.isPending}
      onCancel={() => {
        if (!action.isPending) onClose(false);
      }}
      footer={
        <Space wrap>
          <Button
            disabled={action.isPending}
            onClick={() => (preview ? setPreview(undefined) : onClose(false))}
          >
            {preview ? '返回修改' : '取消'}
          </Button>
          <Button
            type="primary"
            danger={merge && !!preview}
            loading={action.isPending}
            disabled={!name.trim() || (merge ? !otherId : !highRank || !secondName.trim())}
            onClick={() => action.mutate()}
          >
            {preview ? (merge ? '确认合并' : '确认拆分') : '预览分组'}
          </Button>
        </Space>
      }
    >
      <Space orientation="vertical" size={14} style={{ width: '100%' }}>
        {canMerge && (
          <Segmented
            block
            disabled={locked}
            value={mode}
            onChange={setMode}
            options={[
              { value: 'split', label: '一场拆成两组' },
              { value: 'merge', label: '两组合为一场' },
            ]}
          />
        )}
        <Typography.Text type="secondary">
          使用当前赛事已保存的设置（{match.bo}
          ），不含编辑页未保存的修改。按原报名时间和各分路名额重新排候补。
        </Typography.Text>
        {merge ? (
          <>
            <QueryError error={candidates.error} retry={candidates.refetch} />
            <Select
              aria-label="并入赛事"
              placeholder="选择要并入当前场的赛事"
              style={{ width: '100%' }}
              virtual={false}
              value={otherId}
              onChange={setOtherId}
              loading={candidates.isFetching}
              disabled={locked}
              showSearch={{ optionFilterProp: 'label' }}
              notFoundContent="暂无其他待选人常规赛"
              options={candidates.data?.matches.map((m) => ({
                value: m.id,
                label: `#${m.id} ${m.name} · ${m.bo} · ${range(m)} · ${m._count.signups}人${m.date ? ' · ' + new Date(m.date).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : ''}`,
              }))}
            />
            {other && (
              <Alert
                showIcon
                type="warning"
                title={`确认后移除「${other.name}」，所有报名转入当前场。`}
                description="按两场最宽的连续段位范围开放报名。时间、赛制、队长分路、报名密码和冠军池均以当前场为准。"
              />
            )}
          </>
        ) : (
          <>
            <Select
              aria-label="段位分界"
              style={{ width: '100%' }}
              virtual={false}
              value={highRank}
              options={options}
              onChange={setHighRank}
              disabled={locked}
            />
            <Typography.Text type="secondary">
              {options.length
                ? '按当前段位分配，缺失时使用报名段位。低段组保留当前赛事，高段组新建并复制赛制、时间、报名密码和冠军池等设置。'
                : '当前段位范围不足以拆分，请先修改报名段位限制。'}
            </Typography.Text>
          </>
        )}
        <label>
          {merge ? '合并后名称' : '低段组名称'}
          <Input
            value={name}
            maxLength={100}
            disabled={locked}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {!merge && (
          <label>
            高段组名称
            <Input
              value={secondName}
              maxLength={100}
              disabled={locked}
              onChange={(e) => setSecondName(e.target.value)}
            />
          </label>
        )}
        {preview?.groups.map((g) => (
          <Alert
            key={g.name}
            type="info"
            title={g.name}
            description={`${range(g)} · 正式 ${g.formal} 人 · 候补 ${g.waitlisted} 人`}
          />
        ))}
      </Space>
    </Modal>
  );
}
