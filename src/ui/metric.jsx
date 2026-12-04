import React from 'react';
import { AGENT_LABELS, DIM_NOTES, DIM_TAB_ORDER, DIM_TABS } from '../lib/constants';
import { METRIC_GROUPS } from '../metric-catalog';
import { agentStats, fmtMs, fmtValue, shortAttrKey } from '../lib/format';
import { MetricColumns, PromHistogram } from '../ui/charts';
import { AttrChip, DimensionBlock } from './common';
import { SignalValueList } from '../ui/dict';
import { resolveMetricCharts, toHistogram } from '../services/metric-map';
import { breakdownFromShards, breakdownLabelOf, metricStatFromShards } from '../services/obs-adapter';
import {
    AuthorizationExecuteCountCard,
    AuthorizationPreauthorizeCountCard,
    AuthorizationPreauthorizeDurationCard,
    ClientOperationDurationCard,
    InputTokensCard,
    NegotiationCountCard,
    NegotiationRoundsCard,
    NotificationCountCard,
    OutputTokensCard,
    StepCountCard,
    StepDurationCard,
    StreamingDurationCard,
    SubstepCountCard,
    SubstepDurationCard,
    TaskCountCard,
    TaskDurationCard,
    WorkflowCountCard,
    WorkflowDurationCard,
} from './finalized-metric-cards';

/** 已定稿指标（docs/指标展示定稿.md）：API 模式下走 run 时间窗直查 Prometheus 的专属卡片。 */
const FINALIZED_METRIC_CARDS = {
    'gen_ai.agent.a2at.workflow.duration': WorkflowDurationCard,
    'gen_ai.agent.a2at.workflow.count': WorkflowCountCard,
    'gen_ai.agent.a2at.step.duration': StepDurationCard,
    'gen_ai.agent.a2at.step.count': StepCountCard,
    'gen_ai.client.operation.duration': ClientOperationDurationCard,
    'gen_ai.agent.a2at.task.duration': TaskDurationCard,
    'gen_ai.agent.a2at.task.count': TaskCountCard,
    'gen_ai.agent.a2a.streaming.duration': StreamingDurationCard,
    'gen_ai.agent.a2at.negotiation.rounds': NegotiationRoundsCard,
    'gen_ai.agent.a2at.negotiation.count': NegotiationCountCard,
    'gen_ai.agent.a2at.notification.count': NotificationCountCard,
    'gen_ai.agent.a2at.authorization.preauthorize.count': AuthorizationPreauthorizeCountCard,
    'gen_ai.agent.a2at.authorization.execute.count': AuthorizationExecuteCountCard,
    'gen_ai.agent.a2at.authorization.preauthorize.duration': AuthorizationPreauthorizeDurationCard,
    'gen_ai.agent.a2at.substep.duration': SubstepDurationCard,
    'gen_ai.agent.a2at.substep.count': SubstepCountCard,
    'gen_ai.client.inference.usage.input_tokens': InputTokensCard,
    'gen_ai.client.inference.usage.output_tokens': OutputTokensCard,
};

export function MetricContent({ dim, task, charts }) {
    const band = Number.isNaN(Date.parse(task.startedAt))
        ? null
        : { from: Date.parse(task.startedAt), to: Date.parse(task.startedAt) + task.durationMs };
    if (dim === 'workflow') {
        const m = task.metrics || {};
        const dur = m.taskDuration || {};
        return (
            <>
                <div className="obs-metric-grid">
                    <div className="obs-chip"><span className="obs-chip-value">{m.taskCount ?? '—'}</span><span className="obs-chip-label">任务计数 · task.count</span></div>
                    <div className="obs-chip"><span className="obs-chip-value">{fmtMs(dur.avg)}</span><span className="obs-chip-label">任务时长均值 · task.duration</span></div>
                    <div className="obs-chip"><span className="obs-chip-value">{fmtMs(dur.p95)}</span><span className="obs-chip-label">P95 任务时长</span></div>
                    <div className="obs-chip"><span className="obs-chip-value">{task.spanCount}</span><span className="obs-chip-label">Span 数</span></div>
                </div>
                <div className="obs-attr-row obs-attr-row-note">
                    <span className="obs-attr-row-label">task.duration / task.count 维度属性：</span>
                    <AttrChip k="extension.name" v="task-t" />
                    <AttrChip k="task.type" v={task.taskType} />
                    <AttrChip k="task.object" v={task.runId} />
                </div>
                {m.promql && (
                    <div className="obs-panel">
                        <div className="obs-panel-title"><span>PromQL（真实栈查询）</span></div>
                        <div className="obs-promql">
                            {m.promql.duration}<br />
                            {m.promql.count}
                        </div>
                    </div>
                )}
                <SignalValueList dim="workflow" task={task} charts={charts} band={band} />
            </>
        );
    }
    if (dim === 'agent') {
        const stats = agentStats(task);
        const total = Math.max(task.durationMs, 1);
        return (
            <>
                <div className="obs-metric-grid">
                    <div className="obs-chip"><span className="obs-chip-value">{stats.length}</span><span className="obs-chip-label">参与智能体</span></div>
                    <div className="obs-chip"><span className="obs-chip-value">{stats.filter((e) => e.errors > 0).length}</span><span className="obs-chip-label">异常智能体</span></div>
                    <div className="obs-chip"><span className="obs-chip-value">{stats.reduce((a, e) => a + e.messages, 0)}</span><span className="obs-chip-label">处理消息总数</span></div>
                </div>
                <div className="obs-panel">
                    <div className="obs-panel-title">
                        <span>智能体负载 · 按 Span 耗时占比</span>
                        <span className="obs-panel-note">总观测窗口 {fmtMs(total)}</span>
                    </div>
                    <table className="obs-ops-table">
                        <thead><tr><th>智能体</th><th>Span</th><th>处理消息</th><th>累计耗时</th><th>平均耗时</th><th>负载占比</th><th>异常</th></tr></thead>
                        <tbody>
                            {stats.map((e) => (
                                <tr key={e.service}>
                                    <td>
                                        <div className="obs-agent-cell">
                                            <span>{AGENT_LABELS[e.service] || e.service}</span>
                                            <AttrChip k="gen_ai.agent.name" v={e.service} />
                                        </div>
                                    </td>
                                    <td>{e.spans}</td>
                                    <td>{e.messages}</td>
                                    <td>{fmtMs(e.totalMs)}</td>
                                    <td>{fmtMs(e.avgMs)}</td>
                                    <td>
                                        <div className="obs-load">
                                            <div className="obs-load-bar"><span style={{ width: `${e.share}%` }} /></div>
                                            <span className="obs-load-num">{e.share}%</span>
                                        </div>
                                    </td>
                                    <td>{e.errors > 0 ? <span className="obs-pill obs-pill-err">{e.errors}</span> : '—'}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <SignalValueList dim="agent" task={task} charts={charts} band={band} />
            </>
        );
    }
    // A2A-T 消息（默认）
    const spans = task.trace?.spans || [];
    const m = task.metrics || {};
    const handled = spans.filter((s) => s.kind === 'SERVER');
    const sent = spans.filter((s) => s.kind === 'CLIENT' && s.operationName === 'SendMessage');
    const streamEvents = spans.filter((s) => s.operationName === 'SendStreamingMessage-event').length;
    const errCount = spans.filter((s) => s.status === 'error').length;
    const handledAvg = handled.length ? Math.round(handled.reduce((a, s) => a + s.durationMs, 0) / handled.length) : 0;
    return (
        <>
            <div className="obs-metric-grid">
                <div className="obs-chip"><span className="obs-chip-value">{handled.length}</span><span className="obs-chip-label">处理消息 · SendMessage(S)</span></div>
                <div className="obs-chip"><span className="obs-chip-value">{sent.length}</span><span className="obs-chip-label">发起消息 · SendMessage(C)</span></div>
                <div className="obs-chip"><span className="obs-chip-value">{fmtMs(handledAvg)}</span><span className="obs-chip-label">平均消息处理耗时</span></div>
                <div className="obs-chip"><span className="obs-chip-value">{streamEvents}</span><span className="obs-chip-label">流式事件 · streaming</span></div>
                <div className="obs-chip"><span className="obs-chip-value">{errCount}</span><span className="obs-chip-label">异常 span · error.type</span></div>
            </div>
            <div className="obs-panel">
                <div className="obs-panel-title">
                    <span>A2A 协议操作指标 · gen_ai.client.operation.duration</span>
                    <span className="obs-panel-note">单位 s</span>
                </div>
                <table className="obs-ops-table">
                    <thead><tr><th>操作</th><th>维度属性</th><th>次数</th><th>平均耗时</th></tr></thead>
                    <tbody>
                        {(m.operations || []).map((op) => (
                            <tr key={op.operation}>
                                <td>{op.operation}</td>
                                <td>
                                    <div className="obs-attr-row">
                                        <AttrChip k="operation.name" v={op.operation} />
                                        <AttrChip k="gen_ai.system" v="A2A" />
                                    </div>
                                </td>
                                <td>{op.count}</td>
                                <td>{op.avgDurationS} s</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <SignalValueList dim="message" task={task} charts={charts} band={band} />
        </>
    );
}

const BREAKDOWN_LABEL_TEXT = {
    'gen_ai.agent.a2a.operation.name': '操作类型',
    'gen_ai.agent.name': '智能体',
};

/** 单指标卡片：名称 + 含义 + 指标类型（Histogram/Counter，悬停说明）+ 头部值 + 图表（有分解时用竖向柱状图，横轴为分解维度值）。 */
function MetricCard({ metric, task, charts, usingApi, dataset }) {
    const Finalized = usingApi ? FINALIZED_METRIC_CARDS[metric.name] : null;
    if (Finalized) return <Finalized metric={metric} task={task} />;
    const resolved = usingApi ? resolveMetricCharts(metric.name, charts) : null;
    const missing = usingApi && resolved && resolved.status !== 'ok';
    const missingText = {
        unsupported: '页面未配置此指标映射，或查询服务未返回该指标。',
        unavailable: '指标数据源不可用。',
        empty: '当前时间窗口没有采样数据（本运行未触发或未导出）。',
    }[resolved?.status] || '查询服务未返回该指标数据。';
    const hist = usingApi
        ? (resolved?.hist ? toHistogram(resolved.base, resolved.hist, metric.unit) : null)
        : dataset?.charts?.histograms?.[metric.name] || null;
    const breakdownLabel = usingApi ? breakdownLabelOf(metric.name) : null;
    const breakdown = usingApi && resolved?.status === 'ok' && breakdownLabel
        ? breakdownFromShards(resolved.base, breakdownLabel, task.signals || []) : [];
    const stat = usingApi && resolved?.status === 'ok'
        ? metricStatFromShards(resolved.base, task.signals || []) : null;

    // 头部值：有分解取最高项；histogram 取 avg；counter 取累计末值
    let headline = null;
    let headlineNote = '';
    if (breakdown.length > 0) {
        headline = fmtValue(metric.unit, breakdown[0].avg);
        headlineNote = `${BREAKDOWN_LABEL_TEXT[breakdownLabel] || '维度'}最高 · ${breakdown[0].label} · ${breakdown[0].count} 次`;
    } else if (stat?.avg != null) {
        headline = fmtValue(metric.unit, stat.avg);
        headlineNote = `平均 · Σsum / Σcount · ${stat.count ?? '—'} 次观测`;
    } else if (stat?.value != null) {
        headline = fmtValue(metric.unit, stat.value);
        headlineNote = '累计值（本次执行）';
    } else if (!usingApi) {
        const vals = (task.signals || []).filter((s) => s.metric === metric.name).flatMap((s) => s.samples || []);
        if (vals.length) {
            headline = fmtValue(metric.unit, vals[vals.length - 1].value);
            headlineNote = '采样值';
        }
    }

    // 图表取舍：有分解 → 竖向柱状图；直方图 → le 桶分布；计数器 → 不画图，只显示累计值
    const showHist = metric.type === 'histogram' && hist && hist.buckets.length > 0;

    return (
        <div className={`obs-mcard ${missing ? 'obs-mcard-missing' : ''}`}>
            <div className="obs-mcard-head">
                <span className="obs-mcard-name" title={metric.name}>{metric.name}</span>
                <span className="obs-mcard-type" title="Metric 指标类型（数据聚合方式），非图表展示形式">{metric.type === 'histogram' ? 'Histogram' : 'Counter'}</span>
            </div>
            {metric.desc && <div className="obs-mcard-desc" title={metric.desc}>{metric.desc}</div>}
            <div className="obs-mcard-body">
                {missing ? (
                    <div className="obs-sig-none obs-prom-missing">
                        查询服务未返回该指标数据（本运行未触发或服务端未导出）。
                    </div>
                ) : (
                    <>
                        {headline != null && (
                            <div className="obs-mcard-value">
                                <span className="obs-chip-value">{headline}</span>
                                <span className="obs-chip-label">{headlineNote}</span>
                            </div>
                        )}
                        {breakdown.length > 0 && <MetricColumns rows={breakdown} unit={metric.unit} />}
                        {breakdown.length === 0 && showHist && <PromHistogram hist={hist} />}
                        {headline == null && !breakdown.length && !showHist && (
                            <div className="obs-sig-none obs-prom-missing">此运行在该时间窗口内没有采样点。</div>
                        )}
                    </>
                )}
            </div>
        </div>
    );
}

/**
 * API / 模拟两种模式下统一的指标卡片视图：
 * 顶部一行采集信息，下面按维度（协作工作流 / A2A-T 消息 / Agent）分区展示各自的指标卡片，
 * 区块顺序 DIM_TAB_ORDER 与 Log 页页签共用（lib/constants.jsx）。
 */
export function MetricPromTab({ task, dataset, charts = null }) {
    const usingApi = !!charts;
    const collection = dataset?.collection;
    const allMetrics = METRIC_GROUPS.flatMap((g) => g.metrics);
    const rangeLabel = collection ? (collection.windowMin >= 60 ? `${collection.windowMin / 60}h` : `${collection.windowMin}m`) : '5m';
    return (
        <>
            <div className="obs-attr-row obs-attr-row-note">
                <span className="obs-attr-row-label">采集：</span>
                <AttrChip k="周期" v={collection?.intervalSec ? `${collection.intervalSec}s` : '15s'} />
                {collection?.retentionHours > 0 && <AttrChip k="保留" v={`${collection.retentionHours}h`} />}
                <span className="obs-panel-note">
                    {(usingApi ? 'Observability Query Service · OTLP histogram' : (collection?.storage || 'Prometheus / Thanos'))
                        + (collection?.note ? ` · ${collection.note}` : '')}
                </span>
            </div>
            {DIM_TAB_ORDER.map((key) => {
                const t = DIM_TABS.find((d) => d.key === key);
                const metrics = allMetrics.filter((m) => m.dim === key);
                return (
                    <DimensionBlock key={key} label={t.label} note={`${DIM_NOTES[key]} · ${metrics.length} 个指标`}>
                        <div className="obs-mcards">
                            {metrics.map((m) => (
                                <MetricCard key={m.name} metric={m} task={task} charts={charts} usingApi={usingApi} dataset={dataset} />
                            ))}
                        </div>
                    </DimensionBlock>
                );
            })}
        </>
    );
}
