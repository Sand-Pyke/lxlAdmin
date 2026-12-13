import { useRef, useState } from 'react';
import { Alert, App, Button, Descriptions, Form, Input, Modal, Select } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, post, request } from '../api/client';
import { SHOP_CATEGORIES } from '../api/shop';
import type { ShopItem, User } from '../api/types';
import { QueryError } from './shared';

type Gift = { user: User; item: ShopItem; note: string };
type Receipt = {
  user_id: number;
  item_id: number;
  order_id: number;
  item: string;
  expires_at: string | null;
};

function giftLabel(item: ShopItem) {
  const category =
    SHOP_CATEGORIES.find((entry) => entry.value === item.category)?.label ?? item.category;
  const duration = item.durationDays
    ? `${item.durationDays} 天`
    : item.effectType === 'DECORATION'
      ? '永久'
      : '1 张';
  return `${item.name} · ${category} · ${duration}`;
}

export default function GiftForm({
  user,
  onLock,
  onClear,
}: {
  user: User | null;
  onLock: (locked: boolean) => void;
  onClear: () => void;
}) {
  const client = useQueryClient();
  const { message } = App.useApp();
  const [form] = Form.useForm<{ itemId: number; note?: string }>();
  const [draft, setDraft] = useState<Gift | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const submitted = useRef(false);
  const shop = useQuery({
    queryKey: ['shop'],
    queryFn: ({ signal }) => request<{ items: ShopItem[] }>('/api/admin/shop', { signal }),
    staleTime: 0,
  });
  const gifts = (shop.data?.items ?? []).filter((item) => item.enabled);
  function close() {
    onLock(false);
    setDraft(null);
    setUncertain(false);
  }
  const send = useMutation({
    retry: false,
    mutationFn: async (gift: Gift) => {
      const receipt = await post<Receipt>('/api/admin/points/gift', {
        userId: gift.user.id,
        itemId: gift.item.id,
        note: gift.note,
      });
      if (
        receipt.user_id !== gift.user.id ||
        receipt.item_id !== gift.item.id ||
        !receipt.order_id
      ) {
        throw new ApiError('无法核对发放结果', 0);
      }
      return receipt;
    },
    onSuccess: () => {
      void message.success('礼品已发放，用户已收到站内通知');
      form.resetFields();
      close();
      onClear();
    },
    onError: (error) => {
      if (!(error instanceof ApiError) || error.status < 400 || error.status >= 500)
        setUncertain(true);
    },
    onSettled: () => {
      submitted.current = false;
      void client.invalidateQueries({ queryKey: ['shop'] });
    },
  });
  return (
    <>
      <QueryError error={shop.error} retry={shop.refetch} />
      <Form
        form={form}
        layout="vertical"
        disabled={!!draft}
        onFinish={({ itemId, note }) => {
          const item = gifts.find((row) => row.id === itemId);
          if (!user || !item || item.stock === 0) {
            void message.warning('请重新选择获奖用户和可用礼品');
            return;
          }
          send.reset();
          onLock(true);
          setDraft({ user, item, note: note?.trim() ?? '' });
        }}
      >
        <Form.Item
          name="itemId"
          label="商城礼品"
          rules={[{ required: true, message: '请选择礼品' }]}
          extra="每次发放一件，按商城库存、领取资格和限购规则校验。用户无需支付冠军币。"
        >
          <Select
            virtual={false}
            showSearch={{ optionFilterProp: 'label' }}
            placeholder="按名称或分类搜索礼品"
            loading={shop.isFetching}
            notFoundContent={shop.isFetching ? '加载中…' : '暂无匹配的上架商品'}
            options={gifts.map((item) => ({
              value: item.id,
              label:
                giftLabel(item) +
                (item.stock === null
                  ? ''
                  : item.stock === 0
                    ? ' · 已售罄'
                    : ` · 剩余 ${item.stock}`),
              disabled: item.stock === 0,
            }))}
          />
        </Form.Item>
        <Form.Item name="note" label="奖励说明" extra="用户可以在通知中看到这段说明。">
          <Input.TextArea
            rows={3}
            maxLength={500}
            showCount
            placeholder="例如：冬季赛决赛 MVP 奖励（可选）"
          />
        </Form.Item>
        <Button type="primary" htmlType="submit" disabled={!user || !!draft || shop.isError}>
          核对赠送信息
        </Button>
      </Form>
      {send.data && (
        <Alert
          style={{ marginTop: 20 }}
          type="success"
          showIcon
          title="赠送成功"
          description={`${send.variables.user.username}（UID ${send.data.user_id}）已收到「${send.data.item}」，订单号 ${send.data.order_id}。`}
        />
      )}
      <Modal
        title="确认赠送"
        open={!!draft}
        closable={!send.isPending && !uncertain}
        maskClosable={false}
        keyboard={!send.isPending && !uncertain}
        okText={uncertain ? '已核实，重新填写' : '确认赠送'}
        cancelText="返回修改"
        confirmLoading={send.isPending}
        cancelButtonProps={{ disabled: send.isPending || uncertain }}
        onCancel={close}
        onOk={() => {
          if (uncertain) {
            close();
            form.resetFields();
            onClear();
            send.reset();
          } else if (draft && !submitted.current) {
            submitted.current = true;
            send.mutate(draft);
          }
        }}
      >
        {draft && (
          <Descriptions
            column={1}
            items={[
              {
                key: 'user',
                label: '获奖用户',
                children: `${draft.user.username}（UID ${draft.user.id}）`,
              },
              { key: 'game', label: '游戏 ID', children: draft.user.profile?.gameName || '未填写' },
              { key: 'item', label: '礼品', children: giftLabel(draft.item) },
              { key: 'note', label: '奖励说明', children: draft.note || '无' },
            ]}
          />
        )}
        {send.error && (
          <Alert
            type={uncertain ? 'warning' : 'error'}
            showIcon
            title={uncertain ? '发放结果待核实，请先查看用户通知或背包，避免重复赠送' : '赠送失败'}
            description={send.error.message}
          />
        )}
      </Modal>
    </>
  );
}
