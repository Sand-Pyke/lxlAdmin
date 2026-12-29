import { useEffect, useState } from 'react';
import {
  App,
  Button,
  Card,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { request } from '../api/client';
import { QueryError } from '../components/shared';
import LiveRewardHistory from '../components/LiveRewardHistory';

type Mode = 'AUTO' | 'LIVE' | 'OFFLINE';
type Room = { id: number; userId: number; name: string; url: string; mode: Mode; live: boolean };
type Streamer = { id: number; username: string; name: string };
type RoomForm = { userId: number; url: string };
type Change =
  | { method: 'POST'; body: RoomForm }
  | { method: 'PATCH'; body: { id: number; url?: string; mode?: Mode } }
  | { method: 'DELETE'; body: { id: number } };

const roomPath = '/api/admin/live-rooms';
const modeOptions = [
  { value: 'AUTO', label: '自动' },
  { value: 'LIVE', label: '手动开播' },
  { value: 'OFFLINE', label: '手动下播' },
];

export default function LiveRooms() {
  const [tab, setTab] = useState('rooms');
  return (
    <>
      <Typography.Title level={2} style={{ margin: 0 }}>
        直播管理
      </Typography.Title>
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          { key: 'rooms', label: '直播间列表', children: <RoomList active={tab === 'rooms'} /> },
          {
            key: 'rewards',
            label: '直播奖励记录',
            children: <LiveRewardHistory active={tab === 'rewards'} />,
          },
        ]}
      />
    </>
  );
}

function RoomList({ active }: { active: boolean }) {
  const [form] = Form.useForm<RoomForm>();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Room | null>(null);
  const [search, setSearch] = useState('');
  const [keyword, setKeyword] = useState('');
  const client = useQueryClient();
  const { message } = App.useApp();
  const rooms = useQuery({
    queryKey: ['live-rooms'],
    enabled: active,
    queryFn: ({ signal }) => request<{ rooms: Room[] }>(roomPath, { signal }),
    refetchInterval: 15000,
  });
  useEffect(() => {
    const timer = window.setTimeout(() => setKeyword(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  const people = useQuery({
    queryKey: ['live-room-users', keyword],
    enabled: open && !editing,
    queryFn: ({ signal }) =>
      request<{ users: Streamer[] }>(`${roomPath}?search=${encodeURIComponent(keyword)}`, {
        signal,
      }),
  });
  const save = useMutation({
    mutationFn: ({ method, body }: Change) =>
      request<{ msg: string }>(roomPath, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    onSuccess: async ({ msg }, change) => {
      void message.success(msg);
      if (change.method === 'POST' || (change.method === 'PATCH' && change.body.url !== undefined))
        setOpen(false);
      await client.invalidateQueries({ queryKey: ['live-rooms'] });
    },
    onError: (error) => void message.error(error.message),
  });

  function openForm(room: Room | null) {
    form.resetFields();
    if (room) form.setFieldsValue({ url: room.url });
    setEditing(room);
    setSearch('');
    setKeyword('');
    setOpen(true);
  }

  return (
    <>
      <Card
        extra={
          <Button type="primary" onClick={() => openForm(null)}>
            添加直播间
          </Button>
        }
      >
        <Typography.Paragraph type="secondary">
          录入有效赛果时，开播且参赛的主播每轮获得 100 冠军币。跨夜赛事可在北京时间次日 06:00 前结算，沿用开赛日的手动状态，当天有新设置时以新设置为准。
        </Typography.Paragraph>
        {rooms.error ? <QueryError error={rooms.error} retry={rooms.refetch} /> : null}
        <Table<Room>
          rowKey="id"
          loading={rooms.isPending}
          dataSource={rooms.data?.rooms ?? []}
          scroll={{ x: 620 }}
          locale={{ emptyText: '暂无直播间' }}
          columns={[
            { title: '直播人', dataIndex: 'name' },
            {
              title: '直播间',
              dataIndex: 'url',
              render: (url: string) => (
                <a href={url} target="_blank" rel="noopener noreferrer">
                  打开链接
                </a>
              ),
            },
            {
              title: '当前状态',
              dataIndex: 'live',
              render: (live: boolean) => (
                <Tag color={live ? 'red' : 'default'}>{live ? '直播中' : '未开播'}</Tag>
              ),
            },
            {
              title: '状态设置',
              render: (_, room) => (
                <Select<Mode>
                  virtual={false}
                  aria-label={`${room.name}的直播状态`}
                  value={room.mode}
                  disabled={save.isPending}
                  options={modeOptions}
                  style={{ width: 118 }}
                  onChange={(mode) => save.mutate({ method: 'PATCH', body: { id: room.id, mode } })}
                />
              ),
            },
            {
              title: '操作',
              render: (_, room) => (
                <Space>
                  <Button size="small" onClick={() => openForm(room)}>
                    编辑链接
                  </Button>
                  <Popconfirm
                    title="移除此直播间？"
                    onConfirm={() => save.mutate({ method: 'DELETE', body: { id: room.id } })}
                  >
                    <Button size="small" danger disabled={save.isPending}>
                      移除
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </Card>
      <Modal
        title={editing ? '编辑直播链接' : '添加直播间'}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => form.submit()}
        confirmLoading={save.isPending}
        okText="保存"
        cancelText="取消"
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={(values) => {
            if (editing)
              save.mutate({ method: 'PATCH', body: { id: editing.id, url: values.url } });
            else save.mutate({ method: 'POST', body: values });
          }}
        >
          {editing ? (
            <Typography.Paragraph>{editing.name}</Typography.Paragraph>
          ) : (
            <Form.Item
              label="直播人"
              name="userId"
              rules={[{ required: true, message: '请选择直播人' }]}
            >
              <Select<number>
                virtual={false}
                showSearch={{ filterOption: false, onSearch: setSearch }}
                placeholder="搜索账号、昵称或游戏名"
                loading={people.isFetching || search.trim() !== keyword}
                options={(people.data?.users ?? []).map(({ id, name, username }) => ({
                  value: id,
                  label: name === username ? name : `${name}（${username}）`,
                }))}
              />
            </Form.Item>
          )}
          {people.error && !editing ? (
            <QueryError error={people.error} retry={people.refetch} />
          ) : null}
          <Form.Item
            label="直播链接"
            name="url"
            rules={[{ required: true, message: '请输入直播链接' }]}
          >
            <Input maxLength={2000} placeholder="https://…" />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
