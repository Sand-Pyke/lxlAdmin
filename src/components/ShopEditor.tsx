import {
  Alert,
  App,
  Button,
  Col,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Switch,
  Tag,
  Upload,
} from 'antd';
import { UploadOutlined } from '@ant-design/icons';
import { useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { request, post } from '../api/client';
import {
  imageSource,
  MAX_INT,
  SHOP_CATEGORIES,
  shopFormValues,
  shopPayload,
  validateShopImage,
} from '../api/shop';
import type { ShopForm } from '../api/shop';
import type { ShopItem } from '../api/types';
import { AVATAR_FRAMES, SHOP_AVATAR_FRAME_PRESETS, findAvatarFrame } from '../data/avatar-frames';
import { NAMEPLATE_STYLES, SHOP_NAMEPLATE_PRESETS, nameplateImage } from '../data/nameplates';
import { DYNAMIC_BACKGROUNDS } from '../data/dynamic-backgrounds';
import { findShopFont, SHOP_FONTS } from '../api/shop-fonts';
import { CARD_BACKGROUNDS, findCardBackground, isCardImage } from '../api/card-backgrounds';
import { CardBackgroundPreview } from './CardBackground';
import { CAREER_BACKGROUNDS, findCareerBackground } from '../api/career-backgrounds';
import { DEFAULT_TITLE_ICON, isUploadedTitleIcon, TITLE_ICONS } from '../api/title-icons';
import { normalizeTitleBackground, titleForeground } from '../api/title-colors';
import '@fontsource-variable/noto-serif-sc';
import '@fontsource/ma-shan-zheng';
import '@fontsource/zcool-qingke-huangyou';
import '@fontsource/zcool-kuaile';
import '@fontsource/long-cang';
import '../styles/shop.css';
import { useViewer } from '../auth';
import { can } from '../permissions/access';
import Permit from './Permit';

async function uploadShopImage(file: File) {
  validateShopImage(file);
  const body = new FormData();
  body.append('file', file);
  const result = await request<{ url: string }>('/api/admin/shop/upload-icon', {
    method: 'POST',
    body,
  });
  if (!imageSource(result.url)) throw new Error('上传服务没有返回有效图片地址');
  return result;
}

export default function ShopEditor({ item, onClose }: { item?: ShopItem; onClose: () => void }) {
  const viewer = useViewer();
  const [form] = Form.useForm<ShopForm>();
  const client = useQueryClient();
  const { message } = App.useApp();
  const category = Form.useWatch('category', form) || item?.category || 'AVATAR_FRAME';
  const icon = Form.useWatch('icon', form) || '';
  const titleIcon = Form.useWatch('titleIcon', form) ?? shopFormValues(item).titleIcon;
  const watchedTitleBackground = Form.useWatch('titleBackground', form);
  const titleBackground = normalizeTitleBackground(watchedTitleBackground ?? shopFormValues(item).titleBackground);
  const frame = Form.useWatch('avatarFrameStyle', form);
  const effect = Form.useWatch('effectValue', form);
  const cardValue = effect === 'custom' ? (isCardImage(icon) ? icon : '') : findCardBackground(effect)?.value;
  const font = category === 'FONT' ? findShopFont(effect) : undefined;
  const name = Form.useWatch('name', form);
  const dynamic = Form.useWatch('dynamicBg', form);
  const canUpload = can(viewer, 'shop.upload');
  const publishedTemplates = useRef(new Map<string, string>());
  const upload = useMutation({
    mutationFn: async (file: File) => {
      if (!canUpload) throw new Error('当前账号没有图片上传权限');
      return uploadShopImage(file);
    },
    onSuccess: (result) => {
      form.setFieldValue('icon', result.url);
      void message.success('图片已上传，保存商品后生效');
    },
  });
  const save = useMutation({
    mutationFn: async (values: ShopForm) => {
      const body = shopPayload(values, item);
      const template =
        category === 'AVATAR_FRAME'
          ? SHOP_AVATAR_FRAME_PRESETS.find((preset) => preset.value === body.avatarFrameStyle)
          : category === 'NAMEPLATE'
            ? SHOP_NAMEPLATE_PRESETS.find((preset) => preset.value === body.effectValue)
            : undefined;
      if (template) {
        if (!canUpload) throw new Error('当前账号没有图片上传权限');
        let url = publishedTemplates.current.get(template.value);
        if (!url) {
          const asset = await fetch(template.image, { signal: AbortSignal.timeout(10_000) });
          if (!asset.ok || !asset.headers.get('content-type')?.includes('image/svg+xml'))
            throw new Error('动态模板素材暂不可用，请刷新后重试');
          const image = new File([await asset.blob()], template.filename, {
            type: 'image/svg+xml',
          });
          url = (await uploadShopImage(image)).url;
          publishedTemplates.current.set(template.value, url);
        }
        body.icon = url;
        if (category === 'AVATAR_FRAME') body.avatarFrameStyle = '';
        else body.effectValue = 'custom';
      }
      return post(item ? `/api/admin/shop/${item.id}` : '/api/admin/shop/create', body);
    },
    onSuccess: async (data) => {
      void message.success(data.msg || '商品已保存');
      onClose();
      await client.invalidateQueries({ queryKey: ['shop'] });
    },
  });
  const busy = save.isPending || upload.isPending;
  const frameTemplate = SHOP_AVATAR_FRAME_PRESETS.find((preset) => preset.value === frame);
  const customImage =
    (category !== 'CARD_BACKGROUND' || effect === 'custom') &&
    category !== 'CAREER_BACKGROUND' &&
    (category === 'BACKGROUND'
      ? !dynamic
      : category === 'AVATAR_FRAME'
        ? !frame
        : category === 'NAMEPLATE'
          ? effect === 'custom'
          : category === 'TITLE'
            ? titleIcon === 'custom'
            : true);
  const preview =
    category === 'CAREER_BACKGROUND'
      ? findCareerBackground(effect)?.image
      : category === 'AVATAR_FRAME' && frame
        ? frameTemplate?.image || findAvatarFrame(frame)?.image
        : category === 'NAMEPLATE' && effect !== 'custom'
          ? SHOP_NAMEPLATE_PRESETS.find((plate) => plate.value === effect)?.image ||
            nameplateImage(effect || 'champion')
          : imageSource(icon);
  return (
    <Modal
      open
      title={item ? `编辑商品 #${item.id}` : '新建商品'}
      width={760}
      onCancel={() => {
        if (!busy) onClose();
      }}
      onOk={() => form.submit()}
      okText="保存商品"
      cancelText="取消"
      confirmLoading={save.isPending}
      okButtonProps={{
        disabled:
          upload.isPending || upload.isError || !can(viewer, item ? 'shop.update' : 'shop.create'),
      }}
      cancelButtonProps={{ disabled: busy }}
      closable={!busy}
      maskClosable={!busy}
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={shopFormValues(item)}
        onFinish={(values) => save.mutate(values)}
        disabled={busy}
        requiredMark={false}
        style={{ marginTop: 24 }}
      >
        {save.error && (
          <Alert
            showIcon
            type="error"
            title="保存未完成"
            description={save.error.message}
            style={{ marginBottom: 20 }}
          />
        )}
        <Row gutter={20}>
          <Col xs={24} sm={12}>
            <Form.Item
              name="category"
              label="商品分类"
              rules={[{ required: true }]}
              extra={item ? '已有商品保留原分类与道具效果。' : undefined}
            >
              <Select
                virtual={false}
                disabled={Boolean(item)}
                options={[
                  ...SHOP_CATEGORIES,
                  ...(item?.category === 'THEME'
                    ? [{ value: 'THEME', label: '主题（历史商品）' }]
                    : []),
                ]}
                onChange={(value) => {
                  upload.reset();
                  form.setFieldsValue({
                    icon: '',
                  titleIcon: '',
                  titleBackground: '',
                    effectValue: value === 'NAMEPLATE' ? 'champion' : '',
                    avatarFrameStyle: value === 'AVATAR_FRAME' ? 'gold' : '',
                    dynamicBg: '',
                  });
                }}
              />
            </Form.Item>
          </Col>
          <Col xs={24} sm={12}>
            <Form.Item
              name="name"
              label="商品名称"
              rules={[{ required: true, whitespace: true, message: '请填写商品名称' }]}
            >
              <Input placeholder="请输入商品名称" />
            </Form.Item>
          </Col>
        </Row>
        {category === 'AVATAR_FRAME' && (
          <Form.Item name="avatarFrameStyle" label="头像框样式">
            <Select
              virtual={false}
              showSearch
              optionFilterProp="label"
              options={[
                ...AVATAR_FRAMES.map((frame) => ({ value: frame.value, label: frame.label })),
                ...(canUpload
                  ? [{ label: '外圈特效 · 动态模板', options: SHOP_AVATAR_FRAME_PRESETS }]
                  : []),
                { value: '', label: '自定义图片' },
              ]}
              onChange={(value) => {
                upload.reset();
                const template = SHOP_AVATAR_FRAME_PRESETS.find((preset) => preset.value === value);
                if (template && !form.getFieldValue('name')?.trim())
                  form.setFieldValue('name', template.name);
                form.setFieldValue('icon', findAvatarFrame(value)?.image || '');
              }}
            />
          </Form.Item>
        )}
        {category === 'NAMEPLATE' && (
          <Form.Item name="effectValue" label="铭牌样式">
            <Select
              virtual={false}
              showSearch
              optionFilterProp="label"
              options={[
                ...NAMEPLATE_STYLES.map((plate) => ({ value: plate.value, label: plate.label })),
                ...(canUpload ? [{ label: '动态模板', options: SHOP_NAMEPLATE_PRESETS }] : []),
                { value: 'custom', label: '自定义横幅' },
              ]}
              onChange={(value) => {
                upload.reset();
                const template = SHOP_NAMEPLATE_PRESETS.find((plate) => plate.value === value);
                if (template && !form.getFieldValue('name')?.trim())
                  form.setFieldValue('name', template.name);
              }}
            />
          </Form.Item>
        )}
        {category === 'TITLE' && (
          <Form.Item
            name="effectValue"
            label="称号文本"
            extra="留空时，新商品默认使用商品名称；已有自定义称号保留原文本。"
          >
            <Input placeholder="例如：ADKING" />
          </Form.Item>
        )}
        {category === 'TITLE' && (
          <Form.Item label="称号背景颜色" htmlFor="shop-title-background" extra="留空使用默认配色，文字颜色会自动适配。">
            <Space wrap>
              <Input
                aria-label="选择称号背景颜色"
                type="color"
                style={{ width: 44, padding: 4 }}
                value={titleBackground || '#6b3ff5'}
                onChange={(event) => form.setFieldValue('titleBackground', event.target.value)}
              />
              <Form.Item name="titleBackground" noStyle>
                <Input id="shop-title-background" placeholder="#6B3FF5" maxLength={7} style={{ width: 116 }} />
              </Form.Item>
              {watchedTitleBackground && (
                <Button onClick={() => form.setFieldValue('titleBackground', '')}>恢复默认</Button>
              )}
            </Space>
          </Form.Item>
        )}
        {category === 'TITLE' && (
          <Form.Item
            name="titleIcon"
            label="称号图标"
            extra="更新后，商城、背包和已佩戴的称号会使用新图标。"
          >
            <Select
              virtual={false}
              options={[
                { value: '', label: '默认 · 星辉印章' },
                ...TITLE_ICONS,
                { value: 'custom', label: '上传自定义图标' },
              ]}
              optionRender={({ value, label }) => (
                <Space>
                  {value !== 'custom' && (
                    <img width={20} height={20} src={String(value || DEFAULT_TITLE_ICON)} alt="" />
                  )}
                  {label}
                </Space>
              )}
              onChange={(value) => {
                upload.reset();
                if (value === 'custom' && !isUploadedTitleIcon(icon)) form.setFieldValue('icon', '');
              }}
            />
          </Form.Item>
        )}
        {category === 'FONT' && (
          <Form.Item
            name="effectValue"
            label="字体样式"
            rules={[{ required: true, message: '请选择字体样式' }]}
          >
            <Select options={SHOP_FONTS} placeholder="请选择字体样式" />
          </Form.Item>
        )}
        {category === 'CARD_BACKGROUND' && (
          <Form.Item name="effectValue" label="卡片背景样式"
            rules={[{ required: true, message: '请选择卡片背景样式' }]}>
            <Select
              virtual={false}
              disabled={busy}
              placeholder="请选择卡片背景样式"
              onChange={() => upload.reset()}
              options={[
                ...(canUpload || effect === 'custom' ? [{ value: 'custom', label: '自定义上传图片' }] : []),
                ...CARD_BACKGROUNDS.map((style) => ({
                  value: style.value,
                  label: (style.animated ? '动态 · ' : '静态 · ') + style.label,
                })),
              ]}
            />
          </Form.Item>
        )}
        {category === 'CAREER_BACKGROUND' && (
          <Form.Item
            name="effectValue"
            label="生涯背景样式"
            rules={[{ required: true, message: '请选择生涯背景样式' }]}
          >
            <Select options={CAREER_BACKGROUNDS} placeholder="请选择生涯背景样式" />
          </Form.Item>
        )}
        {category === 'BACKGROUND' && (
          <Form.Item name="dynamicBg" label="背景样式">
            <Select
              virtual={false}
              options={[
                { value: '', label: '自定义背景图片' },
                ...DYNAMIC_BACKGROUNDS.map((background) => ({
                  value: background.key,
                  label: background.label,
                })),
              ]}
              onChange={(value) => {
                upload.reset();
                if (value) form.setFieldValue('icon', '');
              }}
            />
          </Form.Item>
        )}
        {category === 'ITEM_CARD' && (
          <Alert
            type="info"
            showIcon
            title={
              item
                ? '保留已有道具的专用效果；此处修改商品销售资料。'
                : '新建通用商品不会自动获得免 ban、解禁等专用道具功能。'
            }
            style={{ marginBottom: 20 }}
          />
        )}
        {customImage && (
          <>
            <Form.Item label={category === 'TITLE' ? '自定义图标' : '商品图片'}>
              <Space wrap>
                <Permit permission="shop.upload">
                  <Upload
                    accept=".jpg,.jpeg,.png,.gif,.webp,.svg"
                    showUploadList={false}
                    beforeUpload={(file) => {
                      upload.mutate(file);
                      return false;
                    }}
                    disabled={busy}
                  >
                    <Button icon={<UploadOutlined />} loading={upload.isPending} disabled={busy}>
                      上传图片
                    </Button>
                  </Upload>
                </Permit>
                {icon && (
                  <Button
                    disabled={busy}
                    onClick={() => {
                      form.setFieldValue('icon', '');
                      upload.reset();
                    }}
                  >
                    清除图片
                  </Button>
                )}
              </Space>
              <p className="shop-help">
                支持 JPG / PNG / GIF / WebP / SVG，单张不超过 5MB。
                {category === 'CARD_BACKGROUND' && ' 建议使用 3:4 竖图，图片将居中裁剪铺满卡片。'}
                {category === 'TITLE' ? ' 建议上传透明底的方形图标。' : category === 'NAMEPLATE' ? ' 铭牌建议使用 1000 × 160 横幅。' : ''}
              </p>
            </Form.Item>
            <Form.Item name="icon" label="图片地址或图标" hidden={category === 'TITLE' || category === 'CARD_BACKGROUND'}>
              <Input placeholder="上传后自动填写，也可保留现有图标" />
            </Form.Item>
          </>
        )}
        {!customImage && (
          <Form.Item name="icon" hidden>
            <Input />
          </Form.Item>
        )}
        {upload.error && (
          <Alert
            showIcon
            type="error"
            title="图片上传失败"
            description={upload.error.message}
            action={
              <Button size="small" onClick={() => upload.reset()}>
                保留当前图片
              </Button>
            }
            style={{ marginBottom: 20 }}
          />
        )}
        <div
          className={`shop-preview ${category === 'NAMEPLATE' || category === 'CAREER_BACKGROUND' ? 'shop-preview-wide' : ''}`}
          aria-label="商品预览"
        >
          {category === 'CARD_BACKGROUND' ? (
            cardValue ? (
              <CardBackgroundPreview full value={cardValue} />
            ) : (
              <span>{effect === 'custom' ? '上传图片后可预览选手卡片' : '选择样式后可预览选手卡片'}</span>
            )
          ) : font ? (
            <span style={{ fontFamily: font.family, fontSize: 22 }}>峡谷冠军联赛 · LXL 123</span>
          ) : category === 'AVATAR_FRAME' && frameTemplate ? (
            <div className="shop-preview-avatar-frame">
              <span aria-hidden="true">LXL</span>
              <img src={frameTemplate.image} alt="商品图片预览" />
            </div>
          ) : category === 'TITLE' ? (
            <Tag
              color={titleBackground ? undefined : 'gold'}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 4,
                ...(titleBackground && {
                  background: titleBackground,
                  color: titleForeground(titleBackground),
                  borderColor: titleBackground,
                }),
              }}
            >
              <img
                width={18}
                height={18}
                style={{ objectFit: 'contain' }}
                src={titleIcon === 'custom' ? (isUploadedTitleIcon(icon) ? icon : DEFAULT_TITLE_ICON) : titleIcon || DEFAULT_TITLE_ICON}
                alt=""
              />
              {effect || name || '称号预览'}
            </Tag>
          ) : preview ? (
            <img src={preview} alt="商品图片预览" />
          ) : category === 'AVATAR_FRAME' && frame === 'gold' ? (
            <div className="shop-gold-frame">LXL</div>
          ) : category === 'BACKGROUND' && dynamic ? (
            <Tag color="green">
              动态背景：{DYNAMIC_BACKGROUNDS.find((bg) => bg.key === dynamic)?.label || dynamic}
            </Tag>
          ) : (
            <span className="muted">
              {icon && !imageSource(icon) ? icon : '上传或选择样式后预览'}
            </span>
          )}
        </div>
        <Row gutter={20}>
          <Col xs={24} sm={12}>
            <Form.Item
              name="price"
              label="价格（冠军币）"
              rules={[{ required: true, message: '请填写价格' }]}
              extra="0 币仅限设置了领取资格的商品。"
            >
              <InputNumber min={0} max={MAX_INT} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col xs={24} sm={12}>
            <Form.Item
              name="durationDays"
              label="有效期（天）"
              extra="留空表示永久；消耗型道具按业务规则使用。"
            >
              <InputNumber min={1} max={MAX_INT} style={{ width: '100%' }} placeholder="永久" />
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={20}>
          <Col xs={24} sm={12}>
            <Form.Item name="eligibleMinUserId" label="领取起始名次（User.id）">
              <InputNumber min={1} max={MAX_INT} style={{ width: '100%' }} placeholder="不限" />
            </Form.Item>
          </Col>
          <Col xs={24} sm={12}>
            <Form.Item name="eligibleMaxUserId" label="领取截止名次（User.id）">
              <InputNumber min={1} max={MAX_INT} style={{ width: '100%' }} placeholder="不限" />
            </Form.Item>
          </Col>
        </Row>
        {item ? (
          <Row gutter={20}>
            <Col xs={24} sm={12}>
              <Form.Item name="stock" label="库存" extra="留空不限，0 表示售罄。">
                <InputNumber
                  min={0}
                  max={MAX_INT}
                  style={{ width: '100%' }}
                  placeholder="不限库存"
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item name="enabled" label="上架状态" valuePropName="checked">
                <Switch checkedChildren="上架" unCheckedChildren="下架" />
              </Form.Item>
            </Col>
          </Row>
        ) : (
          <Alert
            type="info"
            title="新商品默认上架且不限库存，创建后可编辑库存和上下架状态。"
            style={{ marginBottom: 20 }}
          />
        )}
        <Form.Item name="description" label="商品描述">
          <Input.TextArea rows={3} placeholder="请输入商品说明" />
        </Form.Item>
      </Form>
    </Modal>
  );
}
