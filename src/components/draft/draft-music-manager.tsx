import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CustomerServiceOutlined, UploadOutlined } from '@ant-design/icons';
import { Alert, App, Button, Modal, Popconfirm, Space, Spin, Typography, Upload } from 'antd';
import {
  deleteDraftMusic,
  draftMusicChannelName,
  draftMusicQueryKey,
  loadDraftMusic,
  uploadDraftMusic,
} from '../../api/draft';

export function DraftMusicManager() {
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const { message } = App.useApp();
  const music = useQuery({
    queryKey: draftMusicQueryKey,
    queryFn: ({ signal }) => loadDraftMusic(signal),
    enabled: open,
  });
  const upload = useMutation({
    mutationFn: uploadDraftMusic,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: draftMusicQueryKey });
      void message.success('音乐已上传，可在大屏歌曲列表中选择');
    },
    onError: (error) => void message.error(error.message),
  });
  const remove = useMutation({
    mutationFn: deleteDraftMusic,
    onSuccess: async () => {
      if (typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel(draftMusicChannelName);
        channel.postMessage({ type: 'catalogue-changed' });
        channel.close();
      }
      await client.invalidateQueries({ queryKey: draftMusicQueryKey });
      void message.success('音乐已删除');
    },
    onError: (error) => void message.error(error.message),
  });

  return (
    <>
      <Button
        aria-label="音乐管理"
        size="small"
        icon={<CustomerServiceOutlined />}
        onClick={() => setOpen(true)}
      >
        音乐管理
      </Button>
      <Modal title="大屏音乐管理" open={open} onCancel={() => setOpen(false)} footer={null}>
        <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
          <Upload
            accept=".mp3,.wav,.ogg"
            showUploadList={false}
            disabled={upload.isPending}
            beforeUpload={(file) => {
              if (file.size > 20 * 1024 * 1024) {
                void message.error('单个音乐文件不能超过 20 MB');
              } else {
                upload.mutate(file);
              }
              return Upload.LIST_IGNORE;
            }}
          >
            <Button icon={<UploadOutlined />} loading={upload.isPending}>
              上传音乐
            </Button>
          </Upload>
          <Typography.Text type="secondary">
            支持 MP3、WAV、OGG，单个文件最大 20 MB。上传后，所有赛事的大屏都可以选用。
          </Typography.Text>
          {music.isPending ? (
            <Spin />
          ) : music.error ? (
            <Alert
              type="error"
              title={music.error.message}
              action={<Button onClick={() => void music.refetch()}>重试</Button>}
            />
          ) : music.data.tracks.length ? (
            <ul
              aria-label="大屏歌曲列表"
              style={{ margin: 0, maxHeight: '40vh', overflowY: 'auto', overflowWrap: 'anywhere' }}
            >
              {music.data.tracks.map((track) => (
                <li key={track.src}>
                  <Space style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>{track.name}</span>
                    {track.uploaded ? (
                      <Popconfirm
                        title={`删除「${track.name}」？`}
                        description="删除后，所有赛事的大屏歌曲列表都会移除这首歌。"
                        okText="删除"
                        cancelText="取消"
                        okButtonProps={{ danger: true }}
                        onConfirm={() => remove.mutate(track.src)}
                      >
                        <Button
                          aria-label={`删除 ${track.name}`}
                          size="small"
                          type="text"
                          danger
                          disabled={remove.isPending}
                          loading={remove.isPending && remove.variables === track.src}
                        >
                          删除
                        </Button>
                      </Popconfirm>
                    ) : (
                      <Typography.Text type="secondary">内置</Typography.Text>
                    )}
                  </Space>
                </li>
              ))}
            </ul>
          ) : (
            <Typography.Text type="secondary">暂无音乐</Typography.Text>
          )}
        </Space>
      </Modal>
    </>
  );
}
