import { UploadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Popconfirm, Space, Table, Tag, Typography, Upload } from 'antd';
import { request } from '../api/client';
import { QueryError } from '../components/shared';

type Track = { id: number; title: string; filename: string; bundled: boolean };
const path = '/api/admin/home-music';
const queryKey = ['home-music'];

export default function Music() {
  const client = useQueryClient();
  const { message } = App.useApp();
  const music = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      request<{ tracks: Track[]; pendingMigration?: boolean }>(path, { signal }),
  });
  const change = useMutation({
    mutationFn: (item: File | number) => {
      if (typeof item === 'number') return request(path + '?id=' + item, { method: 'DELETE' });
      const body = new FormData();
      body.set('file', item);
      return request(path, { method: 'POST', body, timeoutMs: 120_000 });
    },
    onSuccess: async (_, item) => {
      await client.invalidateQueries({ queryKey });
      void message.success(typeof item === 'number' ? '已从首页歌单删除' : '已添加到首页歌单');
    },
    onError: (error) => void message.error(error.message),
  });
  const disabled = !music.data || music.data.pendingMigration || change.isPending;
  return (
    <Space orientation="vertical" size={16} style={{ width: '100%' }}>
      <Typography.Title level={2} style={{ margin: 0 }}>
        音乐管理
      </Typography.Title>
      <Card
        title="首页歌单"
        extra={
          <Upload
            accept=".mp3,.wav,.ogg"
            showUploadList={false}
            disabled={disabled}
            beforeUpload={(file) => {
              if (file.size > 20 * 1024 * 1024) void message.error('单个音乐文件不能超过 20 MB');
              else change.mutate(file);
              return Upload.LIST_IGNORE;
            }}
          >
            <Button
              type="primary"
              disabled={disabled}
              icon={<UploadOutlined />}
              loading={change.isPending && typeof change.variables !== 'number'}
            >
              上传音乐
            </Button>
          </Upload>
        }
      >
        <Typography.Paragraph type="secondary">
          支持 MP3、WAV、OGG，单个文件最大 20 MB。文件名用作歌名。刷新首页后按列表顺序循环播放。
        </Typography.Paragraph>
        {music.error && <QueryError error={music.error} retry={music.refetch} />}
        <Table<Track>
          rowKey="id"
          loading={music.isPending}
          dataSource={music.data?.tracks ?? []}
          locale={{
            emptyText: music.data?.pendingMigration
              ? '等待用户端完成音乐表迁移，完成后请刷新页面。'
              : '歌单为空，首页仅显示黑猫开关',
          }}
          columns={[
            {
              title: '歌曲',
              dataIndex: 'title',
              render: (title: string, track) => (
                <Space wrap>
                  <span style={{ overflowWrap: 'anywhere' }}>{title}</span>
                  {track.bundled && <Tag>内置</Tag>}
                </Space>
              ),
            },
            {
              title: '格式',
              width: 80,
              render: (_, track) => track.filename.split('.').pop()?.toUpperCase(),
            },
            {
              title: '操作',
              width: 80,
              render: (_, track) => (
                <Popconfirm
                  title={`删除「${track.title}」？`}
                  description="首页歌单将移除这首歌，删除后无法撤销。"
                  okText="删除"
                  cancelText="取消"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => change.mutate(track.id)}
                >
                  <Button
                    type="link"
                    danger
                    disabled={change.isPending}
                    loading={change.isPending && change.variables === track.id}
                  >
                    删除
                  </Button>
                </Popconfirm>
              ),
            },
          ]}
        />
      </Card>
    </Space>
  );
}
