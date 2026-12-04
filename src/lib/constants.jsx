import React from 'react';
import {BrandMark, LangfuseMark} from '../ui/icons';
import {GRAFANA_ICON_PATH, PROMETHEUS_ICON_PATH} from '../brand-icons';

export const DEFAULT_LANGFUSE_URL = 'http://1.92.124.203/langfuse/';
export const DEFAULT_GRAFANA_URL = 'http://1.92.124.203/grafana/';
export const DEFAULT_PROMETHEUS_URL = 'http://1.92.124.203/prometheus/';
/* --------------------------------------------------------------------------
 * i18n — register this plugin's menu labels into the Portal i18n instance at
 * bundle-load time. The Portal's bundle-loader registers manifest labelKeys
 * AFTER the plugin script executes and skips labels already registered
 * (i18n.exists), so registering here wins and keeps proper zh translations
 * without patching the Portal main bundle. English literals display as-is in
 * the English UI.
 * ------------------------------------------------------------------------ */

export const AGENT_LABELS = {
    'coordinator-agent': '协调智能体',
    'fault-diagnosis-agent': '故障诊断',
    'topology-agent': '拓扑分析',
    'workbench-agent': '工单执行',
    'capacity-agent': '容量分析',
    'inspection-agent': '巡检执行',
    'WAIMO Complaint Agent': 'WAIMO 投诉智能体',
    'Transport Complaint Agent': '运输投诉智能体',
    'West-GD NETSpirit': '粤西网络先锋',
    'East-GD NETSpirit': '粤东网络先锋',
};

export const SPAN_KIND_LABELS = { CLIENT: 'C', SERVER: 'S', INTERNAL: 'I', PRODUCER: 'P', CONSUMER: 'C' };

/** Span kind 完整名称（属性查看器「类型」项显示用）。 */
export const SPAN_KIND_NAMES = { INTERNAL: 'Internal', CLIENT: 'Client', SERVER: 'Server', PRODUCER: 'Provider', CONSUMER: 'Consumer' };

export const DEFAULT_DATA_URL = '/plugins/observation-center/mock-collab-tasks.json';

export const TASK_TYPE_LABELS = {
    'fault-diagnosis': '故障诊断',
    'network-inspection': '网络巡检',
    'service-provisioning': '业务开通',
    'emergency-drill': '应急演练',
    'capacity-analysis': '容量分析',
    'enterprise-private-line-complaint-handling': '企业专线投诉处理',
};

export const SIGNAL_TABS = [
    { key: 'metric', label: 'Metric' },
    { key: 'trace', label: 'Trace' },
    { key: 'log', label: 'Log' },
    { key: 'dict', label: '数据信号字典' },
];

/** 维度区块顺序：协作工作流 → A2A-T 消息 → Agent（Metric 页分组区块与 Log 页页签共用）。 */
export const DIM_TAB_ORDER = ['workflow', 'message', 'agent'];

export const DIM_TABS = [
    { key: 'message', label: 'A2A-T 消息' },
    { key: 'workflow', label: '协作工作流' },
    { key: 'agent', label: 'Agent' },
];

export const DIM_NOTES = {
    message: 'A2A 协议操作与 Task / Negotiation / Notification / Authorization 扩展',
    workflow: '工作流与步骤执行（workflow / step）',
    agent: '智能体子步骤与模型 Token 用量',
};

/** Log 页维度区块说明（对齐信号目录 Log 章；Metric / 字典页用 DIM_NOTES，勿混用）。 */
export const LOG_DIM_NOTES = {
    message: 'message 事件',
    workflow: 'workflow / step 事件',
    agent: 'agent.lcm（生命周期）/ substep 事件）',
};

/** 右侧属性查看器：统一显示 Span / 日志的属性（属性名 + 值 表格）。 */

export const THIRD_PARTY_CARDS = [
    {
        key: 'langfuse',
        name: 'Langfuse',
        component: 'Langfuse',
        latin: 'langfuse.com · 开源 LLM 可观测平台',
        status: 'ready',
        statusLabel: '已接入',
        accent: '#6366f1',
        icon: <LangfuseMark />,
        desc: '开源 LLM 应用可观测平台：Trace 追踪、评测、指标观测。门户已自部署 Langfuse v4。',
        linked: '已接入 · 自部署站点',
        openHint: '在新页面打开自部署 Langfuse',
        site: 'https://langfuse.com',
    },
    {
        key: 'grafana',
        name: 'Grafana',
        component: 'Grafana',
        latin: 'grafana.com · 开源可视化看板',
        status: 'ready',
        statusLabel: '已接入',
        accent: '#6366f1',
        icon: <BrandMark path={GRAFANA_ICON_PATH} />,
        desc: '开源指标可视化与监控看板（Grafana Labs），支持 Prometheus、Loki 等多种数据源。门户已自部署 Grafana。',
        linked: '已接入 · 自部署站点',
        openHint: '在新页面打开自部署 Grafana',
        site: 'https://grafana.com',
    },
    {
        key: 'prometheus',
        name: 'Prometheus（普罗米修斯）',
        component: 'Prometheus',
        latin: 'prometheus.io · 开源指标与告警',
        status: 'ready',
        statusLabel: '已接入',
        accent: '#6366f1',
        icon: <BrandMark path={PROMETHEUS_ICON_PATH} />,
        desc: '开源指标采集、时序数据库与告警引擎（CNCF 毕业项目），通常与 Grafana 配套使用。门户已自部署 Prometheus。',
        linked: '已接入 · 自部署站点',
        openHint: '在新页面打开自部署 Prometheus',
        site: 'https://prometheus.io',
    },
];
