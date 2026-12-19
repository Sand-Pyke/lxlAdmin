import { App, Form, Input, InputNumber, Modal, Radio, Select, Space, Typography } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { post } from '../api/client';
import {
  SEASON_SCHEDULE_MODE_LABEL,
  type SeasonScheduleMode,
  type SeasonTeamRankLimits,
} from '../api/seasons';
import type { Season } from '../api/types';
import { USER_RANKS } from '../api/user-actions';

const beijingDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const rankedOptions = USER_RANKS.filter((rank) => rank && rank !== '未定段').map((rank) => ({
  value: rank,
  label: rank,
}));
const rankOptions = [{ value: '', label: '不限' }, ...rankedOptions];

type Fields = {
  name: string;
  startDate?: string;
  scheduleMode?: SeasonScheduleMode;
  minSignupRank: string;
  maxSignupRank: string;
  teamMaxRank: string;
  teamMaxRankCount: number;
};

export default function SeasonEditor({
  season,
  onClose,
}: {
  season?: SeasonTeamRankLimits &
    Pick<
      Season,
      'id' | 'name' | 'start_date' | 'schedule_mode' | 'min_signup_rank' | 'max_signup_rank'
    >;
  onClose: () => void;
}) {
  const [form] = Form.useForm<Fields>();
  const teamMaxRank = Form.useWatch('teamMaxRank', form);
  const { message } = App.useApp();
  const client = useQueryClient();
  const initialDate = season?.start_date ? beijingDate.format(new Date(season.start_date)) : '';
  const initialMode = season ? (season.schedule_mode ?? undefined) : 'ROUND_ROBIN';
  const initialMinRank = season?.min_signup_rank ?? '翡翠';
  const initialMaxRank = season?.max_signup_rank ?? '';
  const initialTeamLimits = {
    teamMaxRank: season?.team_max_rank ?? '',
    teamMaxRankCount: season?.team_max_rank_count ?? 3,
  };
  const save = useMutation({
    mutationFn: (values: Fields) => {
      const teamLimitsChanged =
        values.teamMaxRank !== initialTeamLimits.teamMaxRank ||
        values.teamMaxRankCount !== initialTeamLimits.teamMaxRankCount;
      return season
        ? post('/api/admin/season/update', {
            seasonId: season.id,
            name: values.name,
            startDate: values.startDate === initialDate ? undefined : values.startDate || null,
            scheduleMode: values.scheduleMode === initialMode ? undefined : values.scheduleMode,
            ...((values.minSignupRank !== initialMinRank ||
              values.maxSignupRank !== initialMaxRank) && {
              minSignupRank: values.minSignupRank,
              maxSignupRank: values.maxSignupRank,
            }),
            ...(teamLimitsChanged && {
              teamMaxRank: values.teamMaxRank,
              teamMaxRankCount: values.teamMaxRankCount,
            }),
          })
        : post('/api/admin/season/create', values);
    },
    onSuccess: ({ msg }) => {
      void message.success(msg || (season ? '战队赛已更新' : '战队赛已创建'));
      void client.invalidateQueries({ queryKey: ['seasons'] });
      if (season) void client.invalidateQueries({ queryKey: ['season-board', season.id] });
      onClose();
    },
    onError: (error) => void message.error(error.message),
  });

  return (
    <Modal
      title={season ? '编辑战队赛' : '创建战队赛'}
      open
      okText={season ? '保存' : '创建'}
      onCancel={onClose}
      onOk={() => form.submit()}
      confirmLoading={save.isPending}
      cancelButtonProps={{ disabled: save.isPending }}
      closable={!save.isPending}
      mask={{ closable: !save.isPending }}
      keyboard={!save.isPending}
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={{
          name: season?.name,
          startDate: initialDate,
          scheduleMode: initialMode,
          minSignupRank: initialMinRank,
          maxSignupRank: initialMaxRank,
          ...initialTeamLimits,
        }}
        onFinish={(values) => save.mutate(values)}
      >
        <Form.Item label="战队赛名称" name="name" rules={[{ required: true, whitespace: true }]}>
          <Input maxLength={100} />
        </Form.Item>
        <Form.Item
          label="赛程模式"
          name="scheduleMode"
          rules={[{ required: !season }]}
          extra="组内循环至少 4 队。登峰组瑞士轮由 8 队直接参赛，首轮随机抽签，3 胜晋级、3 负淘汰。"
        >
          <Radio.Group
            options={Object.entries(SEASON_SCHEDULE_MODE_LABEL).map(([value, label]) => ({
              value,
              label,
            }))}
          />
        </Form.Item>
        <Form.Item label="最低报名段位" name="minSignupRank">
          <Select virtual={false} options={rankOptions} />
        </Form.Item>
        <Form.Item
          label="最高报名段位"
          name="maxSignupRank"
          dependencies={['minSignupRank']}
          rules={[
            ({ getFieldValue }) => ({
              validator: async (_, maximum: string) => {
                const minimum = getFieldValue('minSignupRank') as string;
                if (
                  minimum &&
                  maximum &&
                  USER_RANKS.indexOf(maximum) > USER_RANKS.indexOf(minimum)
                ) {
                  throw new Error('最高报名段位不能低于最低报名段位');
                }
              },
            }),
          ]}
        >
          <Select virtual={false} options={rankOptions} />
        </Form.Item>
        <Typography.Title level={5}>段位限制要求</Typography.Title>
        <Typography.Paragraph type="secondary">
          适用于本届赛事的每支队伍，队长、首发和替补都计入。
        </Typography.Paragraph>
        <Space size={12} wrap align="start">
          <Form.Item label="队伍最高段位" name="teamMaxRank">
            <Select virtual={false} options={rankOptions} style={{ width: 120 }} />
          </Form.Item>
          <Form.Item
            label="最高段位每队人数"
            name="teamMaxRankCount"
            rules={[{ required: true, type: 'integer', min: 0, max: 7 }]}
          >
            <InputNumber min={0} max={7} step={1} disabled={!teamMaxRank} />
          </Form.Item>
        </Space>
        <Form.Item
          label="赛程起始日（第一周周六）"
          name="startDate"
          extra={season ? '如需调整已生成的场次，请在管理页使用赛程调整功能。' : undefined}
          rules={[
            {
              validator: async (_, value?: string) => {
                if (
                  value &&
                  value !== initialDate &&
                  new Date(`${value}T00:00:00Z`).getUTCDay() !== 6
                ) {
                  throw new Error('请选择周六');
                }
              },
            },
          ]}
        >
          <Input type="date" />
        </Form.Item>
      </Form>
    </Modal>
  );
}
