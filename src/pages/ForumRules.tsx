import { useState } from 'react';
import {
  Alert,
  App,
  Button,
  Drawer,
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
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { request, post, params } from '../api/client';
import { dateText, Refresh, QueryError } from '../components/shared';

const endpoint = '/api/admin/community/rules';
const labels = { BLOCK: '禁止发布', MASK: '星号替换', ALLOW: '白名单', PASS: '允许发布' };
type Action = keyof typeof labels;
type Row = {
  id: number;
  phrase: string;
  action: Action;
  category: string;
  updatedAt: string;
  createdAt: string;
  scope: string;
  userId: number;
  rule: string;
};
type InputRule = { id?: number; phrases: string; action: Action; category: string };
type Result = { action: Action; category: string; rule: string; text: string };
const actions = (['BLOCK', 'MASK', 'ALLOW'] as const).map((value) => ({
  value,
  label: labels[value],
}));
const tag = (action: Action) => (
  <Tag color={action === 'BLOCK' ? 'red' : action === 'MASK' ? 'orange' : 'green'}>
    {labels[action]}
  </Tag>
);

export default function ForumRules() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('words');
  const [page, setPage] = useState(1);
  const [category, setCategory] = useState('');
  const [q, search] = useState('');
  const [editing, edit] = useState<InputRule>();
  const [text, setText] = useState('');
  const { message } = App.useApp();
  const client = useQueryClient();
  const logs = tab === 'logs',
    allow = tab === 'allow';
  const list = useQuery({
    enabled: open && tab !== 'test',
    queryKey: ['forum-rules', tab, page, category, q],
    queryFn: ({ signal }) =>
      request<{ items: Row[]; total: number; categories: string[] }>(
        endpoint +
          '?' +
          params({
            page,
            category,
            q,
            logs: logs ? 1 : 0,
            action: allow ? 'ALLOW' : logs ? '' : 'filtered',
          }),
        { signal },
      ),
  });
  const categories = (list.data?.categories ?? []).map((value) => ({ label: value, value }));
  const update = useMutation({
    mutationFn: (body: object) => post(endpoint, body),
    onError: (e) => void message.error(e.message),
    onSuccess: async (data) => {
      void message.success(data.msg);
      edit(undefined);
      setPage(1);
      await client.invalidateQueries({ queryKey: ['forum-rules'] });
    },
  });
  const test = useMutation({
    mutationFn: (value: string) => post<{ result: Result }>(endpoint, { op: 'test', text: value }),
    onError: (e) => void message.error(e.message),
  });
  const result = test.data?.result;
  const changeTab = (value: string) => {
    setTab(value);
    search('');
    setCategory('');
    setPage(1);
    test.reset();
  };
  return (
    <>
      <Button onClick={() => setOpen(true)}>内容审核</Button>
      <Drawer
        title="论坛内容审核"
        open={open}
        onClose={() => {
          setOpen(false);
          setText('');
          test.reset();
        }}
        size="large"
      >
        <Tabs
          activeKey={tab}
          onChange={changeTab}
          items={[
            { key: 'words', label: '敏感词库' },
            { key: 'allow', label: '白名单' },
            { key: 'test', label: '在线测试' },
            { key: 'logs', label: '审核记录' },
          ]}
        />
        {tab === 'test' ? (
          <Space orientation="vertical" style={{ width: '100%' }} size={16}>
            <Typography.Text type="secondary">
              使用当前词库和广告规则测试，不发布内容，不写入审核记录。
            </Typography.Text>
            <Input.TextArea
              placeholder="输入一段待测试文字"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                test.reset();
              }}
              rows={6}
              showCount
              maxLength={500}
              disabled={test.isPending}
            />
            <Button
              type="primary"
              disabled={!text.trim()}
              loading={test.isPending}
              onClick={() => test.mutate(text)}
            >
              开始检测
            </Button>
            {result && (
              <Alert
                showIcon
                type={
                  result.action === 'BLOCK'
                    ? 'error'
                    : result.action === 'MASK'
                      ? 'warning'
                      : 'success'
                }
                title={labels[result.action]}
                description={
                  <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                    {result.category && (
                      <div>
                        命中 {result.category} · {result.rule}
                      </div>
                    )}
                    {result.text}
                  </div>
                }
              />
            )}
          </Space>
        ) : (
          <Space orientation="vertical" size={16} style={{ width: '100%' }}>
            <Typography.Text type="secondary">
              {logs
                ? '仅记录命中规则的发布尝试，不保存原文。仅核心管理员可见。'
                : allow
                  ? '仅放行被白名单覆盖的文字，帖内其他内容仍需审核。'
                  : '保存后立即生效，标题、正文、评论和楼中楼均会检查。广告引流特征另行自动检测。'}
            </Typography.Text>
            <Space wrap>
              <Input.Search
                key={tab}
                placeholder={logs ? '搜索命中规则' : '搜索词条'}
                allowClear
                onSearch={(v) => {
                  search(v);
                  setPage(1);
                }}
              />
              {!allow && (
                <Select
                  aria-label="筛选类别"
                  style={{ width: 120 }}
                  value={category}
                  options={[{ value: '', label: '全部类别' }, ...categories]}
                  onChange={(v) => {
                    setCategory(v);
                    setPage(1);
                  }}
                />
              )}
              {!logs && (
                <Button
                  type="primary"
                  onClick={() =>
                    edit({
                      phrases: '',
                      category: category || '其他',
                      action: allow ? 'ALLOW' : 'BLOCK',
                    })
                  }
                >
                  新增 / 批量导入
                </Button>
              )}
              <Refresh run={list.refetch} loading={list.isFetching} />
            </Space>
            <QueryError error={list.error} retry={list.refetch} />
            <Table<Row>
              size="small"
              rowKey="id"
              dataSource={list.data?.items}
              loading={list.isPending}
              scroll={{ x: 610 }}
              pagination={{
                current: page,
                pageSize: 15,
                total: list.data?.total,
                showSizeChanger: false,
                onChange: setPage,
                showTotal: (n) => '共 ' + n + ' 条',
              }}
              columns={
                logs
                  ? [
                      { title: '时间', dataIndex: 'createdAt', render: dateText },
                      { title: '用户 ID', dataIndex: 'userId' },
                      { title: '位置', dataIndex: 'scope' },
                      { title: '类别', dataIndex: 'category' },
                      { title: '命中规则', dataIndex: 'rule' },
                      { title: '处理', dataIndex: 'action', render: tag },
                    ]
                  : [
                      {
                        title: '词条',
                        dataIndex: 'phrase',
                        render: (v) => <span style={{ overflowWrap: 'anywhere' }}>{v}</span>,
                      },
                      { title: '类别', dataIndex: 'category', render: (v) => (allow ? '—' : v) },
                      { title: '处理', dataIndex: 'action', render: tag },
                      { title: '更新时间', dataIndex: 'updatedAt', render: dateText },
                      {
                        title: '操作',
                        width: 125,
                        render: (_, item) => (
                          <Space size={0}>
                            <Button
                              type="link"
                              size="small"
                              onClick={() =>
                                edit({
                                  id: item.id,
                                  phrases: item.phrase,
                                  category: item.category,
                                  action: item.action,
                                })
                              }
                            >
                              编辑
                            </Button>
                            <Popconfirm
                              title="确认删除这个词条？"
                              onConfirm={() => update.mutate({ id: item.id, op: 'delete' })}
                            >
                              <Button type="link" size="small" danger>
                                删除
                              </Button>
                            </Popconfirm>
                          </Space>
                        ),
                      },
                    ]
              }
            />
          </Space>
        )}
      </Drawer>
      {editing && (
        <Modal
          title={editing.id ? '编辑词条' : '新增或批量导入'}
          open
          onCancel={() => edit(undefined)}
          confirmLoading={update.isPending}
          okText="保存"
          cancelText="取消"
          okButtonProps={{ disabled: !editing.phrases.trim() }}
          onOk={() => update.mutate({ ...editing, op: 'save' })}
        >
          <Space orientation="vertical" style={{ width: '100%' }} size={14}>
            <Space wrap>
              <Select
                aria-label="处理方式"
                style={{ width: 140 }}
                value={editing.action}
                options={actions}
                onChange={(action) => edit({ ...editing, action })}
              />
              {editing.action !== 'ALLOW' && (
                <Select
                  aria-label="词条类别"
                  style={{ width: 140 }}
                  value={editing.category}
                  options={categories}
                  onChange={(category) => edit({ ...editing, category })}
                />
              )}
            </Space>
            <Input.TextArea
              aria-label="词条"
              rows={editing.id ? 2 : 8}
              placeholder="每行一个词条"
              value={editing.phrases}
              onChange={(e) => edit({ ...editing, phrases: e.target.value })}
            />
            <Typography.Text type="secondary">
              {editing.id
                ? '每条最多 80 字。'
                : '每行一个词条，最多 500 行。繁简体、大小写、符号归一化后重复的词条将跳过。'}
            </Typography.Text>
          </Space>
        </Modal>
      )}
    </>
  );
}
