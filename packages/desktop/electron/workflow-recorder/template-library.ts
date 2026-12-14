export interface WorkflowTemplate {
  id: string;
  name: string;
  description: string;
  keywords: string[];
  apps?: string[];
  automation: 'playwright' | 'uia' | 'api' | 'human';
  risk: 'low' | 'medium' | 'high';
  judgmentPoints: string[];
  acceptance: string;
}

/**
 * Common workflows seen in RPA / AI-agent deployments. The recorder uses these
 * as priors when naming and structuring an episode; unknown episodes fall back
 * to `generic` and can become new templates after review.
 */
export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  {
    id: 'ecommerce-refund',
    name: '电商客服：退款 / 改地址 / 物流异常',
    description: '在订单后台查询订单，核对售后规则，执行退款、改地址或登记物流异常。',
    keywords: ['退款', '退货', '订单', '地址', '物流', '售后', '客服', '工单', 'refund', 'order', 'address'],
    apps: ['chrome', 'msedge', 'firefox'],
    automation: 'playwright',
    risk: 'low',
    judgmentPoints: ['是否符合退款规则', '订单是否已发货', '是否需要人工升级'],
    acceptance: '订单状态、退款金额和备注与预期一致，且没有重复提交。',
  },
  {
    id: 'invoice-entry',
    name: '财务：发票录入 / 查验',
    description: '接收发票，OCR 识别，验真，录入 ERP 或财务系统。',
    keywords: ['发票', '查验', '验真', '报销', '税额', '发票号', 'invoice', 'tax'],
    apps: ['chrome', 'msedge', 'excel'],
    automation: 'api',
    risk: 'medium',
    judgmentPoints: ['发票真伪', '金额/税号是否匹配', '是否重复报销'],
    acceptance: '发票号码、金额、税额与原件一致，验真通过且未重复入账。',
  },
  {
    id: 'bank-reconcile',
    name: '财务：银行流水对账',
    description: '下载银行流水，匹配应收/应付，标记差异并生成对账结果。',
    keywords: ['对账', '流水', '银行', '应收', '应付', '差异', 'reconcile', 'bank'],
    apps: ['chrome', 'msedge', 'excel'],
    automation: 'api',
    risk: 'medium',
    judgmentPoints: ['金额/日期是否匹配', '差异是手续费还是漏单'],
    acceptance: '每笔流水都有匹配结果，差异有备注。',
  },
  {
    id: 'product-listing',
    name: '运营：商品上架 / 多平台发布',
    description: '整理商品资料、图片、标题和属性，发布到电商平台或内容平台。',
    keywords: ['商品', '上架', '发布', '标题', '主图', 'SKU', '类目', 'listing', 'publish'],
    apps: ['chrome', 'msedge', 'excel'],
    automation: 'playwright',
    risk: 'low',
    judgmentPoints: ['类目/属性是否正确', '价格/库存是否同步'],
    acceptance: '商品链接可访问，标题/价格/库存与源表一致。',
  },
  {
    id: 'daily-report',
    name: '运营/财务：日报 / 周报',
    description: '从多个系统导出数据，汇总到 Excel，生成图表并发送。',
    keywords: ['日报', '周报', '报表', '导出', '汇总', '数据', 'report', 'export', 'excel'],
    apps: ['excel', 'chrome', 'msedge'],
    automation: 'api',
    risk: 'low',
    judgmentPoints: ['口径是否一致', '异常数据是否标注'],
    acceptance: '报表数字与源系统一致，收件人/群正确。',
  },
  {
    id: 'crm-entry',
    name: '销售：CRM 录入 / 客户跟进',
    description: '从线索表、邮件或聊天中提取客户信息，查重后录入 CRM 并创建跟进任务。',
    keywords: ['CRM', '线索', '客户', '跟进', '回访', '商机', 'lead', 'customer'],
    apps: ['chrome', 'msedge', 'outlook', 'wechat'],
    automation: 'human',
    risk: 'medium',
    judgmentPoints: ['是否重复客户', '意向等级', '跟进时间'],
    acceptance: '客户字段完整、无重复，跟进任务出现在正确负责人名下。',
  },
  {
    id: 'it-ticket',
    name: 'IT：工单处理',
    description: '接收工单，分类，执行常见修复，必要时升级。',
    keywords: ['工单', 'IT', '账号', '权限', '密码', 'VPN', 'ticket', 'support'],
    apps: ['chrome', 'msedge'],
    automation: 'human',
    risk: 'medium',
    judgmentPoints: ['影响范围', '是否需要管理员权限', '是否升级'],
    acceptance: '工单状态更新，用户确认恢复。',
  },
  {
    id: 'hr-onboarding',
    name: 'HR：入职 / 离职办理',
    description: '收集资料，开通账号，准备设备，完成交接。',
    keywords: ['入职', '离职', '账号', '设备', '交接', 'HR', 'onboarding', 'offboarding'],
    apps: ['chrome', 'msedge', 'excel'],
    automation: 'human',
    risk: 'medium',
    judgmentPoints: ['资料是否齐全', '权限是否回收', '交接是否完成'],
    acceptance: '清单全部完成，账号/设备状态正确。',
  },
  {
    id: 'generic',
    name: '未分类流程',
    description: '录制中没有匹配到已知模板，需要人工命名和补充判断点。',
    keywords: [],
    automation: 'human',
    risk: 'medium',
    judgmentPoints: ['触发条件', '异常处理', '验收标准'],
    acceptance: '人工确认步骤和输出。',
  },
];

export function findTemplate(templateId: string | undefined): WorkflowTemplate {
  return WORKFLOW_TEMPLATES.find((item) => item.id === templateId)
    || WORKFLOW_TEMPLATES[WORKFLOW_TEMPLATES.length - 1];
}
