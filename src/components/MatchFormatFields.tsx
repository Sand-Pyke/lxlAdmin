import { Col, Form, Input, Row, Select, Switch } from 'antd';
import type { FormInstance } from 'antd';
import { BO_OPTIONS, CUSTOM_FORMAT, CUSTOM_TEAM_COUNTS, ROUND_FORMATS } from '../api/matches';
import { USER_RANKS } from '../api/user-actions';

export type MatchFormatValues = {
  bo: string;
  custom_team_count?: number;
  round_formats?: string[];
  min_signup_rank?: string;
  max_signup_rank?: string;
  allow_item_cards?: boolean;
  signup_password?: string;
};

export const defaultCustomFormat = {
  custom_team_count: 4,
  round_formats: ['BO3', 'BO3'],
  min_signup_rank: '',
  max_signup_rank: '',
  allow_item_cards: true,
};

const signupRanks = USER_RANKS.filter((rank) => rank && rank !== '未定段');

export function MatchFormatFields({
  form,
  legacyFormat,
  allowCustom = true,
  allowBo5 = true,
  showSignupPassword = false,
  showSignupRanks = true,
}: {
  form: FormInstance;
  legacyFormat?: string;
  allowCustom?: boolean;
  allowBo5?: boolean;
  showSignupPassword?: boolean;
  showSignupRanks?: boolean;
}) {
  const bo = Form.useWatch('bo', form);
  const teamCount = Form.useWatch('custom_team_count', form) ?? 4;
  const roundCount = teamCount === 4 ? 2 : 3;
  return (
    <>
      <Form.Item
        name="bo"
        label="赛制"
        rules={[{ required: true }]}
        extra={bo === 'BO5' ? '10 人（2 队），一轮决胜，先赢 3 局夺冠。' : undefined}
      >
        <Select
          onChange={(v) => {
            if (v === '竞拍模式') {
              form.setFieldsValue({
                custom_team_count: 8,
                captain_position: '',
                use_fee: false,
              });
            }
          }}
          virtual={false}
          options={[
            ...(legacyFormat
              ? [
                  {
                    value: legacyFormat,
                    label: legacyFormat + '（历史赛制）',
                    disabled: true,
                  },
                ]
              : []),
            ...BO_OPTIONS.filter(
              (value) =>
                (showSignupPassword || value !== '竞拍模式') &&
                (allowCustom || (value !== CUSTOM_FORMAT && value !== '竞拍模式')) &&
                (allowBo5 || value !== 'BO5'),
            ).map((value) => ({ value, label: value })),
          ]}
        />
      </Form.Item>
      {bo === '竞拍模式' && (
        <Form.Item
          name="custom_team_count"
          label="竞拍规模"
          rules={[{ required: true }, { type: 'enum', enum: [6, 8], message: '请选择六队或八队' }]}
          extra="创建后在赛事管理指定队长。五路不限报名人数，每队 125 金，10 金起拍，60 金封顶。全程 BO3，决赛 BO5，禁用费用与道具卡。"
        >
          <Select
            options={[6, 8].map((value) => ({
              value,
              label: value + ' 队 · ' + value * 5 + ' 名上场选手 + ' + value + ' 名队长',
            }))}
          />
        </Form.Item>
      )}
      {bo === CUSTOM_FORMAT && (
        <>
          <Form.Item name="custom_team_count" label="正式参赛人数" rules={[{ required: true }]}>
            <Select
              virtual={false}
              options={CUSTOM_TEAM_COUNTS.map((value) => ({
                value,
                label: value * 5 + ' 人（' + value + ' 队）',
              }))}
              onChange={(count: number) => {
                const current: string[] = form.getFieldValue('round_formats') ?? [];
                form.setFieldValue(
                  'round_formats',
                  Array.from(
                    { length: count === 4 ? 2 : 3 },
                    (_, index) => current[index] ?? 'BO3',
                  ),
                );
              }}
            />
          </Form.Item>
          {Array.from({ length: roundCount }, (_, index) => (
            <Form.Item
              key={index}
              name={['round_formats', index]}
              label={'第 ' + (index + 1) + ' 轮赛制'}
              rules={[{ required: true }]}
            >
              <Select
                virtual={false}
                options={ROUND_FORMATS.map((value) => ({ value, label: value }))}
              />
            </Form.Item>
          ))}
          <Form.Item name="allow_item_cards" label="允许使用道具卡" valuePropName="checked">
            <Switch />
          </Form.Item>
          {showSignupPassword && (
            <Form.Item name="signup_password" label="报名密码" preserve={false}>
              <Input.Password placeholder="选填，留空为公开报名" autoComplete="new-password" />
            </Form.Item>
          )}
        </>
      )}
      {showSignupRanks && (
        <Row gutter={12}>
          <Col span={12}>
            <Form.Item name="min_signup_rank" label="最低报名段位">
              <Select
                virtual={false}
                options={[
                  { value: '', label: '不限' },
                  ...signupRanks.map((value) => ({ value, label: value + '及以上' })),
                ]}
              />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item
              name="max_signup_rank"
              label="最高报名段位"
              dependencies={['min_signup_rank']}
              rules={[
                ({ getFieldValue }) => ({
                  validator: async (_, maximum: string) => {
                    const minimum = getFieldValue('min_signup_rank');
                    if (
                      minimum &&
                      maximum &&
                      signupRanks.indexOf(maximum) > signupRanks.indexOf(minimum)
                    ) {
                      throw new Error('最高报名段位不能低于最低报名段位');
                    }
                  },
                }),
              ]}
            >
              <Select
                virtual={false}
                options={[
                  { value: '', label: '不限' },
                  ...signupRanks.map((value) => ({ value, label: value + '及以下' })),
                ]}
              />
            </Form.Item>
          </Col>
        </Row>
      )}
    </>
  );
}
