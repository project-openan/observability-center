import React from 'react';
import { useEffect, useState } from 'react';
import { getObsConfig } from '../lib/config';
import { createObsClient } from '../services/obs-api';
import {
    METRIC_RETENTION_MS,
    fetchAuthorizationExecuteCount,
    fetchAuthorizationPreauthorizeCount,
    fetchAuthorizationPreauthorizeDuration,
    fetchClientOperationDuration,
    fetchInferenceTokens,
    fetchNegotiationCount,
    fetchNegotiationRounds,
    fetchNotificationCount,
    fetchStepCount,
    fetchStepDuration,
    fetchStreamingDuration,
    fetchSubstepCount,
    fetchSubstepDuration,
    fetchTaskCount,
    fetchTaskDuration,
    fetchWorkflowCount,
    fetchWorkflowDuration,
} from '../services/prom-query';

/** 服务固定配色（与图表序列配色一致；west/east 是 Agent 角色，不产生 workflow 指标）。 */
const SERVICE_COLORS = {
    'complaint-waimo': '#2563eb',
    'complaint-transport': '#059669',
    'complaint-west': '#f46800',
    'complaint-east': '#7c3aed',
};
const FALLBACK_COLORS = ['#0ea5e9', '#ec4899', '#ca8a04', '#14b8a6'];

/** 颜色只由 service 决定（柱与 legend 一致）：已知服务查表，未知服务按名称散列到备用色。 */
const colorOf = (service) => SERVICE_COLORS[service]
    || FALLBACK_COLORS[[...String(service)].reduce((a, c) => a + c.charCodeAt(0), 0) % FALLBACK_COLORS.length];

/** service 短名：complaint-waimo → waimo。 */
const shortService = (s) => String(s || '').replace(/^complaint-/, '');

/**
 * 定稿卡类目标签统一截断规则（§1，更新：前 2 后 6）：len ≤ 前后段长 + 1 原样，
 * 否则 s[0:2] + '…' + s[-6:]。类目一律用 label 原始值拼装（禁止定制短名映射）；tooltip 放完整原始值。
 */
function truncateLabel(s, head = 2, tail = 6) {
    const t = String(s ?? '');
    return t.length <= head + tail + 1 ? t : `${t.slice(0, head)}…${t.slice(-tail)}`;
}

/** 定稿指标卡共用的取数状态机：查询服务 run 窗口取数 + 48h 过期 + 序列缺失 / 查询失败降级（定稿 §7）。 */
function useRunMetric(task, fetch) {
    const [state, setState] = useState({ status: 'loading' });
    useEffect(() => {
        const startMs = Date.parse(task?.startedAt);
        if (Number.isFinite(startMs) && Date.now() - startMs > METRIC_RETENTION_MS) {
            setState({ status: 'expired' });
            return;
        }
        let alive = true;
        setState({ status: 'loading' });
        fetch(createObsClient(getObsConfig()), task?.runId)
            .then((rows) => { if (alive) setState(rows.length ? { status: 'ok', rows } : { status: 'empty' }); })
            .catch((e) => { if (alive) setState({ status: 'error', message: e?.message || String(e) }); });
        return () => { alive = false; };
    }, [task?.runId]);
    return state;
}

/** 卡片外壳（与其他指标卡同构）：名称 + 指标类型（Histogram/Counter）+ 含义 + 定稿降级态。 */
function FinalizedCard({ metric, state, children }) {
    return (
        <div className="obs-mcard">
            <div className="obs-mcard-head">
                <span className="obs-mcard-name" title={metric.name}>{metric.name}</span>
                <span className="obs-mcard-type" title="Metric 指标类型（数据聚合方式），非图表展示形式">{metric.type === 'histogram' ? 'Histogram' : 'Counter'}</span>
            </div>
            {metric.desc && <div className="obs-mcard-desc" title={metric.desc}>{metric.desc}</div>}
            <div className="obs-mcard-body">
                {state.status === 'loading' && <div className="obs-sig-none">正在按本 run 时间窗查询…</div>}
                {state.status === 'expired' && <div className="obs-sig-none">指标已过期（Prometheus 保留 48h），Trace / Log 仍可查。</div>}
                {state.status === 'empty' && <div className="obs-sig-none">本 run 无此指标观测。</div>}
                {state.status === 'error' && <div className="obs-sig-none obs-wfd-error" role="alert">指标查询失败：{state.message}</div>}
                {state.status === 'ok' && children(state.rows)}
            </div>
        </div>
    );
}

/**
 * 定稿卡片 · gen_ai.agent.a2at.workflow.duration（定稿 §2）。
 * x = service_name，y = 平均耗时 ms（零基线）；count 不上版面放 tooltip。
 */
export function WorkflowDurationCard({ metric, task }) {
    const state = useRunMetric(task, fetchWorkflowDuration);
    return (
        <FinalizedCard metric={metric} state={state}>
            {(rows) => (
                <ServiceBars
                    caption="各服务平均耗时 · ms"
                    rows={rows.map((r) => ({
                        key: r.service,
                        service: r.service,
                        labelLines: [truncateLabel(r.service)],
                        value: r.avg,
                        tip: [
                            { k: 'count', v: String(r.count) },
                            { k: 'sum', v: `${Math.round(r.sum)} ms` },
                            { k: 'workflow.type', v: r.workflowType, long: true },
                            { k: 'workflow.status', v: r.status },
                        ],
                    }))}
                />
            )}
        </FinalizedCard>
    );
}

/**
 * 定稿卡片 · gen_ai.agent.a2at.workflow.count（定稿 §3 修正块：count 类统一堆叠口径）。
 * x 轴 = service_name 聚合：failed 段（红色）在柱底部、completed 段（service 色）在上堆叠，
 * 柱高 = 总次数、柱顶标总数；单 status 时退化整柱一色（denied / diagnosis-failed run 的
 * waimo 柱 1 次 failed → 整柱红）。y 整数刻度、零基线；标签 §1 截断。
 * tooltip：workflow.type、status 分计、次数。
 */
export function WorkflowCountCard({ metric, task }) {
    const state = useRunMetric(task, fetchWorkflowCount);
    return (
        <FinalizedCard metric={metric} state={state}>
            {(rows) => (
                <ServiceBars
                    caption="各服务执行次数 · 次"
                    integerTicks
                    rows={rows.map((r) => {
                        const failed = r.statuses
                            .filter((s) => s.status !== 'completed')
                            .reduce((a, s) => a + s.count, 0);
                        const completed = r.total - failed;
                        const segments = [];
                        if (failed > 0) segments.push({ value: failed, color: FAILED_COLOR });
                        if (completed > 0) segments.push({ value: completed, color: colorOf(r.service) });
                        return {
                            key: r.service,
                            service: r.service,
                            labelLines: [truncateLabel(r.service)],
                            value: r.total,
                            segments,
                            tip: [
                                { k: 'workflow.type', v: r.workflowTypes.join(' · '), long: true },
                                { k: 'workflow.status', v: r.statuses.map((s) => `${s.status} ×${s.count}`).join(' · ') },
                                { k: '次数', v: String(r.total) },
                            ],
                        };
                    })}
                />
            )}
        </FinalizedCard>
    );
}

/** step 两卡共用的类目行（定稿 §4/§5 + §1 截断规则）：主行 truncate(agent)、副行 truncate(service)，均为原始值。 */
function stepBarsRow(r, value, tip) {
    return {
        key: `${r.agent}|${r.service}`,
        title: r.agent,
        service: r.service,
        labelLines: [truncateLabel(r.agent), truncateLabel(r.service)],
        value,
        tip,
    };
}

/**
 * 定稿卡片 · gen_ai.agent.a2at.step.duration（定稿 §4）。
 * x 类目 = (agent, service) 组合，每条序列一柱；x 标签主行 agent 名（折行）、副行 service 短名；
 * 柱色按 service（legend）；status 不进展示维度，合并进 tooltip。
 * metric 无步骤名 label（SDK 缺口），步骤名明细看 trace 的 step.<name> span。
 */
export function StepDurationCard({ metric, task }) {
    const state = useRunMetric(task, fetchStepDuration);
    return (
        <FinalizedCard metric={metric} state={state}>
            {(rows) => (
                <ServiceBars
                    caption="平均步骤耗时 · ms"
                    legend
                    rows={rows.map((r) => stepBarsRow(r, r.avg, [
                        { k: 'service', v: r.service },
                        { k: 'count', v: String(r.count) },
                        { k: 'sum', v: `${Math.round(r.sum)} ms` },
                        { k: 'step.status', v: r.statuses.map((s) => `${s.status} ×${s.count}`).join(' · ') },
                    ]))}
                />
            )}
        </FinalizedCard>
    );
}

/**
 * 定稿卡片 · gen_ai.agent.a2at.step.count（定稿 §5 修正块：count 类统一堆叠口径）。
 * x 类目、固定顺序、标签、柱色与 §4 一致（两卡类目对齐）；原"多 status 相加仅 tooltip 分计"
 * 升级为**可见堆叠**：failed 段（红色）在柱底、success 段（service 色）在上，柱高 = 总次数、
 * 柱顶标总数；tooltip 列各 status 计数。y 整数刻度、零基线。
 */
export function StepCountCard({ metric, task }) {
    const state = useRunMetric(task, fetchStepCount);
    return (
        <FinalizedCard metric={metric} state={state}>
            {(rows) => (
                <ServiceBars
                    caption="步骤执行次数 · 次"
                    integerTicks
                    legend
                    rows={rows.map((r) => {
                        const failed = r.statuses
                            .filter((s) => s.status !== 'success')
                            .reduce((a, s) => a + s.count, 0);
                        const success = r.count - failed;
                        const segments = [];
                        if (failed > 0) segments.push({ value: failed, color: FAILED_COLOR });
                        if (success > 0) segments.push({ value: success, color: colorOf(r.service) });
                        return {
                            ...stepBarsRow(r, r.count, [
                                { k: 'service', v: r.service },
                                { k: 'step.status', v: r.statuses.map((s) => `${s.status} ×${s.count}`).join(' · ') },
                                { k: '次数', v: String(r.count) },
                            ]),
                            segments,
                        };
                    })}
                />
            )}
        </FinalizedCard>
    );
}

/**
 * 定稿卡片 · gen_ai.client.operation.duration（定稿 §6）。
 * x 类目 = (operation, service) 组合，每条序列一柱；x 标签主行 truncate(operation)、副行 truncate(service)
 * （§1 统一截断规则，原始值）；柱色按 service（legend）；单位 s（metric 原单位不换算），
 * 柱顶数值 2 位小数；count 仅进 tooltip。无 status 维度；East 无柱正常。
 */
export function ClientOperationDurationCard({ metric, task }) {
    const state = useRunMetric(task, fetchClientOperationDuration);
    return (
        <FinalizedCard metric={metric} state={state}>
            {(rows) => (
                <ServiceBars
                    caption="A2A 操作平均耗时 · s"
                    decimals={2}
                    legend
                    rows={rows.map((r) => ({
                        key: `${r.operation}|${r.service}`,
                        title: r.operation,
                        service: r.service,
                        labelLines: [truncateLabel(r.operation), truncateLabel(r.service)],
                        value: r.avg,
                        tip: [
                            { k: 'service', v: r.service },
                            { k: 'count', v: String(r.count) },
                            { k: 'sum', v: `${r.sum.toFixed(2)} s` },
                        ],
                    }))}
                />
            )}
        </FinalizedCard>
    );
}

/**
 * 定稿卡片 · gen_ai.agent.a2at.task.duration（定稿 §7）。
 * x 类目 = (task_type, service_name, task_object) 三元原始值，每条序列一柱（每序列 count=1，柱值即单任务耗时）；
 * x 标签主行 truncate(task_type)、副行 truncate(service)·truncate(object)（§1 统一截断规则）；
 * 柱色按 service（legend）；零基线、柱顶数值、单位 ms；East 有柱（East 作为 Agent 处理任务）；
 * status 仅进 tooltip；denied run 抢通任务无序列，不渲染。
 */
export function TaskDurationCard({ metric, task }) {
    const state = useRunMetric(task, fetchTaskDuration);
    return (
        <FinalizedCard metric={metric} state={state}>
            {(rows) => (
                <ServiceBars
                    caption="任务平均耗时 · ms"
                    legend
                    rows={rows.map((r) => taskBarsRow(r, r.avg, [
                        { k: 'service', v: r.service },
                        { k: 'task.type', v: r.type, long: true },
                        { k: 'task.object', v: r.object, long: true },
                        { k: 'task.status', v: r.status },
                        { k: 'count', v: String(r.count) },
                        { k: 'sum', v: `${Math.round(r.sum)} ms` },
                    ]))}
                />
            )}
        </FinalizedCard>
    );
}

/** task 两卡共用的类目行（§7/§8 + §1 截断规则）：主行 truncate(task_type)，副行 truncate(service)·truncate(task_object)。 */
function taskBarsRow(r, value, tip) {
    return {
        key: `${r.type}|${r.service}|${r.object}`,
        title: r.type,
        service: r.service,
        labelLines: [truncateLabel(r.type), `${truncateLabel(r.service)}·${truncateLabel(r.object)}`],
        value,
        tip,
    };
}

/**
 * 定稿卡片 · gen_ai.agent.a2at.task.count（定稿 §8 修正块：count 类统一堆叠口径）。
 * 与 task.duration 卡完全同构（类目/顺序/标签对齐），仅 y 轴换成执行次数（整数刻度、零基线）。
 * task_status 由"仅 tooltip"升级为**分段渲染**：failed 段红色、completed 段 service 配色；
 * 每任务单一终态 → 退化为失败任务整柱红（diagnosis-failed run 的 west 诊断任务柱为红色）。
 * 柱高 = 总次数；tooltip：service、task_type、task_object（完整原始值）、task_status、次数。
 */
export function TaskCountCard({ metric, task }) {
    const state = useRunMetric(task, fetchTaskCount);
    return (
        <FinalizedCard metric={metric} state={state}>
            {(rows) => (
                <ServiceBars
                    caption="任务执行次数 · 次"
                    integerTicks
                    legend
                    rows={rows.map((r) => ({
                        ...taskBarsRow(r, r.count, [
                            { k: 'service', v: r.service },
                            { k: 'task.type', v: r.type, long: true },
                            { k: 'task.object', v: r.object, long: true },
                            { k: 'task.status', v: r.status },
                            { k: '次数', v: String(r.count) },
                        ]),
                        segments: [{
                            value: r.count,
                            color: r.status === 'completed' ? colorOf(r.service) : FAILED_COLOR,
                        }],
                    }))}
                />
            )}
        </FinalizedCard>
    );
}

/**
 * 定稿卡片 · gen_ai.agent.a2a.streaming.duration（定稿 §9）。
 * x 类目 = (operation, service) 原始值组合，每条序列一柱（success run 恒 1 根，count=1，柱值即本次流式调用时长）；
 * x 标签主行 truncate(operation)、副行 truncate(service)（§1 截断规则）；
 * 单位 s（metric 原单位不换算），柱顶数值 2 位小数；零基线；tooltip：operation、service、count、sum。
 * denied / diagnosis-failed run 无流式调用 → 无序列，走"本 run 无此指标观测"降级，不渲染空图。
 * 与 §6 卡的 SendStreamingMessage 柱同源同值（同一调用的两个视角，交叉可对账）。
 */
export function StreamingDurationCard({ metric, task }) {
    const state = useRunMetric(task, fetchStreamingDuration);
    return (
        <FinalizedCard metric={metric} state={state}>
            {(rows) => (
                <ServiceBars
                    caption="流式调用耗时 · s"
                    decimals={2}
                    rows={rows.map((r) => ({
                        key: `${r.operation}|${r.service}`,
                        title: r.operation,
                        service: r.service,
                        labelLines: [truncateLabel(r.operation), truncateLabel(r.service)],
                        value: r.avg,
                        tip: [
                            { k: 'service', v: r.service },
                            { k: 'count', v: String(r.count) },
                            { k: 'sum', v: `${r.sum.toFixed(2)} s` },
                        ],
                    }))}
                />
            )}
        </FinalizedCard>
    );
}

/**
 * 定稿卡片 · gen_ai.agent.a2at.negotiation.rounds（定稿 §10 修订版）。
 * 非时间指标：y = 协商轮次（整数刻度、零基线、柱顶数值），柱值 = _sum 原始值（直读总量，不相除）。
 * x 类目 = (negotiation_id, service_name) 原始值组合，**每次协商一根柱**
 * （success run 恒 1 根：West → Transport 信息协商）；x 标签主行 truncate(negotiation_id)
 * （UUID 36 字 → `f3e24d33…8ae0e993` 式）、副行 truncate(service)（§1 截断规则）。
 * negotiation_result → tooltip（同 status 待遇）；tooltip：negotiation_id（完整 UUID）、result、rounds。
 * 无协商的 run → 无序列，走"本 run 无此指标观测"降级，不渲染空图。
 */
export function NegotiationRoundsCard({ metric, task }) {
    const state = useRunMetric(task, fetchNegotiationRounds);
    return (
        <FinalizedCard metric={metric} state={state}>
            {(rows) => (
                <ServiceBars
                    caption="协商轮次 · 轮"
                    integerTicks
                    rows={rows.map((r) => ({
                        key: `${r.negotiationId}|${r.service}`,
                        title: r.negotiationId,
                        service: r.service,
                        labelLines: [truncateLabel(r.negotiationId), truncateLabel(r.service)],
                        value: r.rounds,
                        tip: [
                            { k: 'service', v: r.service },
                            { k: 'result', v: r.result },
                            { k: '轮次', v: String(r.rounds) },
                        ],
                    }))}
                />
            )}
        </FinalizedCard>
    );
}

/** 失败段颜色（negotiation rejected / notification failed，与全插件错误色一致）。 */
const FAILED_COLOR = '#dc2626';

/**
 * 定稿卡片 · gen_ai.agent.a2at.negotiation.count（定稿 §11 修正块：count 类统一堆叠口径）。
 * x 类目 = (service) 聚合，每类目一柱：accepted 段（service 配色）在上、rejected 段（红色）在柱底堆叠，
 * 柱高 = 总协商次数、柱顶标总数；y 整数刻度、零基线；tooltip 列各 result 计数。
 * 该 counter 无 negotiation_id label（仅 rounds 直方图携带），与 §10 rounds 卡类目不对齐——语义使然。
 * 无协商的 run → 无序列，走"本 run 无此指标观测"降级。
 */
export function NegotiationCountCard({ metric, task }) {
    const state = useRunMetric(task, fetchNegotiationCount);
    return (
        <FinalizedCard metric={metric} state={state}>
            {(rows) => (
                <ServiceBars
                    caption="协商次数 · 次"
                    integerTicks
                    rows={rows.map((r) => {
                        const rejected = r.results
                            .filter((s) => s.result === 'rejected')
                            .reduce((a, s) => a + s.count, 0);
                        const accepted = r.total - rejected;
                        const segments = [];
                        if (rejected > 0) segments.push({ value: rejected, color: FAILED_COLOR });
                        if (accepted > 0) segments.push({ value: accepted, color: colorOf(r.service) });
                        return {
                            key: r.service,
                            service: r.service,
                            labelLines: [truncateLabel(r.service)],
                            value: r.total,
                            segments,
                            tip: [
                                { k: 'result', v: r.results.map((s) => `${s.result} ×${s.count}`).join(' · ') },
                                { k: '次数', v: String(r.total) },
                            ],
                        };
                    })}
                />
            )}
        </FinalizedCard>
    );
}

/**
 * 定稿卡片 · gen_ai.agent.a2at.notification.count（定稿 §12：count 类堆叠口径，同 §11）。
 * x 类目 = (notification_topic, service_name) 聚合，每类目一柱：sent 段（service 配色）在上、
 * failed 段（红色）在柱底堆叠，柱高 = sent + failed 总次数、柱顶标总数；y 整数刻度、零基线。
 * x 标签主行 truncate(topic)、副行 truncate(service)（§1 截断规则；已知局限：两个
 * restoration-*.reported 截断后同名，靠 tooltip 完整值区分——定稿决策不处理）。
 * tooltip：topic（标题行完整原始值）、service、sent 数、failed 数。
 * denied / diagnosis-failed 流程早停无通知 → 无序列，走"本 run 无此指标观测"降级。
 */
export function NotificationCountCard({ metric, task }) {
    const state = useRunMetric(task, fetchNotificationCount);
    return (
        <FinalizedCard metric={metric} state={state}>
            {(rows) => (
                <ServiceBars
                    caption="通知发送次数 · 次"
                    integerTicks
                    rows={rows.map((r) => {
                        const segments = [];
                        if (r.failed > 0) segments.push({ value: r.failed, color: FAILED_COLOR });
                        if (r.sent > 0) segments.push({ value: r.sent, color: colorOf(r.service) });
                        return {
                            key: `${r.topic}|${r.service}`,
                            title: r.topic,
                            service: r.service,
                            labelLines: [truncateLabel(r.topic), truncateLabel(r.service)],
                            value: r.total,
                            segments,
                            tip: [
                                { k: 'service', v: r.service },
                                { k: 'sent', v: String(r.sent) },
                                { k: 'failed', v: String(r.failed) },
                            ],
                        };
                    })}
                />
            )}
        </FinalizedCard>
    );
}

/**
 * 定稿卡片工厂 · authorization count 类（定稿 §13/§14，完全同款设计）。
 * x 类目 = (policy.operation.type, service_name) 聚合，每类目一柱；result 堆叠：
 * denied/error 失败段（红色）在柱底、allowed 段（service 配色）在上，柱高 = 总次数、柱顶标总数
 * （红/总即通过率）。y 整数刻度、零基线；标签按 §1 截断规则（demo 恒 add，真实语义 新增/修改/删除）。
 * 授权指标由 complaint-west 记录（OMC Agent）；denied run = §13 整柱红，§14 无序列；
 * diagnosis-failed run 两卡均无序列，走"本 run 无此指标观测"降级。
 */
function makeAuthorizationCountCard(fetch, caption) {
    return function AuthorizationCountCard({ metric, task }) {
        const state = useRunMetric(task, fetch);
        return (
            <FinalizedCard metric={metric} state={state}>
                {(rows) => (
                    <ServiceBars
                        caption={caption}
                        integerTicks
                        rows={rows.map((r) => {
                            const failed = r.results
                                .filter((s) => s.result === 'denied' || s.result === 'error')
                                .reduce((a, s) => a + s.count, 0);
                            const allowed = r.total - failed;
                            const segments = [];
                            if (failed > 0) segments.push({ value: failed, color: FAILED_COLOR });
                            if (allowed > 0) segments.push({ value: allowed, color: colorOf(r.service) });
                            return {
                                key: `${r.operationType}|${r.service}`,
                                title: r.operationType,
                                service: r.service,
                                labelLines: [truncateLabel(r.operationType), truncateLabel(r.service)],
                                value: r.total,
                                segments,
                                tip: [
                                    { k: 'service', v: r.service },
                                    { k: 'result', v: r.results.map((s) => `${s.result} ×${s.count}`).join(' · ') },
                                    { k: '次数', v: String(r.total) },
                                ],
                            };
                        })}
                    />
                )}
            </FinalizedCard>
        );
    };
}

export const AuthorizationPreauthorizeCountCard = makeAuthorizationCountCard(fetchAuthorizationPreauthorizeCount, '预授权次数 · 次');
export const AuthorizationExecuteCountCard = makeAuthorizationCountCard(fetchAuthorizationExecuteCount, '授权执行次数 · 次');

/**
 * 定稿卡片 · gen_ai.agent.a2at.authorization.preauthorize.duration（定稿 §15）。
 * x 类目 = (policy.operation.type, service_name)，与 §13 count 卡类目对齐（同族配对）；
 * y = 平均耗时 ms（_sum / _count，count=1 柱值即该次授权耗时）；零基线、柱顶整数。
 * result → tooltip（不堆叠、不着色，duration 类最简化口径：失败可见性由 §13 红柱承担；
 * 授权拒绝也记录耗时，denied run 本卡正常渲染）。同类目多 result 不处理（demo 每 run 恰好 1 次）。
 * tooltip：operation type（标题行）、service、result、count、sum。
 */
export function AuthorizationPreauthorizeDurationCard({ metric, task }) {
    const state = useRunMetric(task, fetchAuthorizationPreauthorizeDuration);
    return (
        <FinalizedCard metric={metric} state={state}>
            {(rows) => (
                <ServiceBars
                    caption="预授权耗时 · ms"
                    rows={rows.map((r) => ({
                        key: `${r.operationType}|${r.service}|${r.result}`,
                        title: r.operationType,
                        service: r.service,
                        labelLines: [truncateLabel(r.operationType), truncateLabel(r.service)],
                        value: r.avg,
                        tip: [
                            { k: 'service', v: r.service },
                            { k: 'result', v: r.result },
                            { k: 'count', v: String(r.count) },
                            { k: 'sum', v: `${Math.round(r.sum)} ms` },
                        ],
                    }))}
                />
            )}
        </FinalizedCard>
    );
}

/**
 * 定稿卡片 · gen_ai.agent.a2at.substep.duration（定稿 §16）。
 * 与 §4 step.duration 同构（同类目合并规则），但 substep 由执行方记录、agent↔service 一一对应
 * → 每 (agent, service) 恰一条序列（无 step 的 Transport 双柱情况）；
 * x 类目 = (agent, service)，固定顺序 WAIMO → Transport → West-GD → East-GD。
 * y = 平均耗时 ms（零基线、柱顶整数）；tooltip：service、count、sum、各 status 计数。
 * metric 无子步骤名 label（SDK 缺口），明细看 trace 的 substep.<name> span。
 */
export function SubstepDurationCard({ metric, task }) {
    const state = useRunMetric(task, fetchSubstepDuration);
    return (
        <FinalizedCard metric={metric} state={state}>
            {(rows) => (
                <ServiceBars
                    caption="子步骤平均耗时 · ms"
                    rows={rows.map((r) => stepBarsRow(r, r.avg, [
                        { k: 'service', v: r.service },
                        { k: 'count', v: String(r.count) },
                        { k: 'sum', v: `${Math.round(r.sum)} ms` },
                        { k: 'substep.status', v: r.statuses.map((s) => `${s.status} ×${s.count}`).join(' · ') },
                    ]))}
                />
            )}
        </FinalizedCard>
    );
}

/**
 * 定稿卡片 · gen_ai.agent.a2at.substep.count（定稿 §17）。
 * x 类目、固定顺序、标签、柱色与 §16 完全一致（两卡类目对齐）；**status 堆叠**（count 类统一口径）：
 * failed 段（红色）在柱底、success 段（service 色）在上，柱高 = 总子步骤次数、柱顶标总数——
 * denied run 的 success/failed 混合普遍，红段真实渲染。y 整数刻度、零基线。
 * tooltip：service、各 status 计数、次数。
 */
export function SubstepCountCard({ metric, task }) {
    const state = useRunMetric(task, fetchSubstepCount);
    return (
        <FinalizedCard metric={metric} state={state}>
            {(rows) => (
                <ServiceBars
                    caption="子步骤执行次数 · 次"
                    integerTicks
                    rows={rows.map((r) => {
                        const failed = r.statuses
                            .filter((s) => s.status !== 'success')
                            .reduce((a, s) => a + s.count, 0);
                        const success = r.count - failed;
                        const segments = [];
                        if (failed > 0) segments.push({ value: failed, color: FAILED_COLOR });
                        if (success > 0) segments.push({ value: success, color: colorOf(r.service) });
                        return {
                            ...stepBarsRow(r, r.count, [
                                { k: 'service', v: r.service },
                                { k: 'substep.status', v: r.statuses.map((s) => `${s.status} ×${s.count}`).join(' · ') },
                                { k: '次数', v: String(r.count) },
                            ]),
                            segments,
                        };
                    })}
                />
            )}
        </FinalizedCard>
    );
}

/**
 * 定稿卡片工厂 · gen_ai.client.inference.usage.{input,output}_tokens（定稿 §18/§19，完全同款）。
 * x 类目 = (agent, service) + 动态区分维度（本次查询返回序列中实际多值的 label 才进类目；
 * demo 四维度全恒定 → 退化为 (agent, service)，与 substep 卡对齐，生产数据下自动展开）。
 * y = token 数（counter 直读，JVM 私有 = 本 run 消耗）；零基线、柱顶千分位、y 轴 k 缩写；
 * tooltip 永远放全部五维度完整原始值 + 精确 token 数。无堆叠、无合并（消耗量 counter，非次数 counter）。
 */
function makeInferenceTokensCard(direction, caption) {
    return function InferenceTokensCard({ metric, task }) {
        const state = useRunMetric(task, (client, runId) => fetchInferenceTokens(client, runId, direction));
        return (
            <FinalizedCard metric={metric} state={state}>
                {(rows) => (
                    <ServiceBars
                        caption={caption}
                        thousands
                        rows={rows.map((r) => ({
                            key: `${r.agent}|${r.service}|${r.categoryDims.map((d) => d.value).join('|')}`,
                            title: r.agent,
                            service: r.service,
                            labelLines: [
                                truncateLabel(r.agent),
                                truncateLabel(r.service),
                                ...r.categoryDims.map((d) => truncateLabel(d.value)),
                            ],
                            value: r.tokens,
                            tip: [
                                { k: 'service', v: r.dims.service },
                                { k: 'operation', v: r.dims.operation },
                                { k: 'provider', v: r.dims.provider },
                                { k: 'request.model', v: r.dims.requestModel },
                                { k: 'token.modality', v: r.dims.tokenModality },
                                { k: 'tokens', v: r.tokens.toLocaleString('en-US') },
                            ],
                        }))}
                    />
                )}
            </FinalizedCard>
        );
    };
}

export const InputTokensCard = makeInferenceTokensCard('input', '输入 Token 消耗 · token');
export const OutputTokensCard = makeInferenceTokensCard('output', '输出 Token 消耗 · token');

/**
 * 视觉宽度：CJK（含全角标点）计 2、其余计 1——12px 字号下 ≈6.4px/单位。
 */
const visualWidth = (s) => [...String(s)].reduce((a, c) => a + (c.charCodeAt(0) > 0x2e80 ? 2 : 1), 0);
const isCJK = (c) => c && c.charCodeAt(0) > 0x2e80;

/**
 * 单行标签按类目槽宽换行（§1 空间不足的替代方案，取代旋转）：
 * 空格 / CJK 字间 / "…" / "·"（task 副行分隔符）为自然断点，贪心取最大自然断点；
 * 无自然断点时硬切兜底。返回行数组（每行视觉宽 ≤ maxUnits）。
 */
function wrapLabelLine(line, maxUnits) {
    const s = String(line);
    if (visualWidth(s) <= maxUnits) return [s];
    let rest = [...s];
    const lines = [];
    while (rest.length) {
        // 能放下的最长前缀 k
        let w = 0;
        let k = 0;
        while (k < rest.length && w + (isCJK(rest[k]) ? 2 : 1) <= maxUnits) {
            w += isCJK(rest[k]) ? 2 : 1;
            k += 1;
        }
        if (k === 0) k = 1;                                  // 单字符超宽也强制至少放一个，防死循环
        if (k >= rest.length) {
            lines.push(rest.join(''));
            break;
        }
        // 在 [1..k] 内找最大自然断点 p（断点前为行、断点起为下行）
        let p = 0;
        for (let i = 1; i <= k; i++) {
            const prev = rest[i - 1];
            if (prev === ' ' || prev === '…' || prev === '·' || isCJK(prev)) p = i;
        }
        if (p === 0) p = k;                                  // 无自然断点，硬切
        lines.push(rest.slice(0, p).join('').trimEnd());
        rest = rest.slice(p);
        while (rest.length && rest[0] === ' ') rest = rest.slice(1);  // 跳过行首空格
    }
    return lines.length ? lines : [s];
}

/**
 * 竖向柱状图（零基线）。rows = [{ key, title?, service, labelLines, value, tip: [{ k, v, long? }] }]。
 * - 颜色 / legend 按 service；labelLines 为 x 轴标签（末行弱化样式）。
 * - 标签先经 §1 截断，再按类目槽宽动态换行（行数决定图高与底边距），空间不足不再旋转。
 * - integerTicks = true 时 y 轴整数刻度（interval=1；值域过大时回退四分位刻度）。
 * - decimals = N 时柱顶数值与刻度按 N 位小数显示（如秒），默认整数。
 * - thousands = true 时柱顶数值千分位显示、y 轴刻度 k 缩写（§18 token 类口径）。
 * - rows[].segments = [{ value, color }] 时按段自底向上堆叠（count 类口径：柱高 = r.value 总数，
 *   零值段不渲染）；缺省渲染整根 service 色柱。
 */
function ServiceBars({ rows, caption, integerTicks = false, legend = false, decimals = null, thousands = false }) {
    const [hover, setHover] = useState(null);
    const w = 440;
    const slot = (w - 64) / Math.max(rows.length, 1);
    // 每行容量 =（槽宽 − 8px 邻距）/ 6.4px 每视觉单位，向下取整；截断后的标签按此换行
    const wrapUnits = Math.max(4, Math.floor((slot - 8) / 6.4));
    // 换行展开：保留"是否末行（service 弱化样式）"标记
    const barRows = rows.map((r) => {
        const src = r.labelLines || [''];
        const flat = [];
        src.forEach((l, li) => {
            for (const piece of wrapLabelLine(l, wrapUnits)) flat.push({ text: piece, svc: li === src.length - 1 });
        });
        return { ...r, _labels: flat };
    });
    const maxLines = Math.max(...barRows.map((r) => r._labels.length), 2);
    const h = 170 + (maxLines - 2) * 13;
    const padL = 52;
    const padR = 12;
    const padT = 20;
    const padB = 34 + (maxLines - 2) * 13;
    const max = Math.max(...barRows.map((r) => r.value), 1);
    const Y = (v) => padT + (1 - v / max) * (h - padT - padB);
    const barW = Math.min(slot * 0.55, 46);
    const fmtNum = (v) => {
        if (thousands) return v >= 1000 ? (v >= 10000 ? `${Math.round(v / 1000)}k` : `${(v / 1000).toFixed(1)}k`) : String(Math.round(v));
        if (decimals != null) return Number(v).toFixed(decimals);
        return String(Math.round(v));
    };
    const fmtBarLabel = (v) => (thousands ? Math.round(v).toLocaleString('en-US') : fmtNum(v));
    // 整数刻度：1..max（与 y 轴零基线共用 0 刻度）；max > 8 时柱太密，回退四分位刻度
    const intTicks = integerTicks && max <= 8;
    const ticks = intTicks
        ? Array.from({ length: Math.ceil(max) }, (_, i) => i + 1)
        : [0.25, 0.5, 0.75, 1].map((f) => max * f);
    const active = hover != null ? barRows[hover] : null;
    const legendServices = legend ? [...new Set(barRows.map((r) => r.service))] : [];
    return (
        <div className="obs-wfd-wrap">
            <div className="obs-wfd-caption">
                <span>{caption}</span>
                {legendServices.length > 0 && (
                    <div className="obs-wfd-legend">
                        {legendServices.map((s) => (
                            <span key={s}><i style={{ background: colorOf(s) }} />{shortService(s)}</span>
                        ))}
                    </div>
                )}
            </div>
            <svg viewBox={`0 0 ${w} ${h}`} className="obs-chart-svg" role="img" aria-label={caption}>
                {ticks.map((v) => (
                    <g key={v}>
                        <line x1={padL} y1={Y(v)} x2={w - padR} y2={Y(v)} stroke="rgba(127, 127, 127, 0.18)" strokeWidth="1" />
                        <text x={padL - 6} y={Y(v) + 3} textAnchor="end" className="obs-chart-ylabel">{intTicks ? v : fmtNum(v)}</text>
                    </g>
                ))}
                {/* y 轴零基线（非零基线会视觉失真） */}
                <line x1={padL} y1={Y(0)} x2={w - padR} y2={Y(0)} stroke="rgba(127, 127, 127, 0.4)" strokeWidth="1" />
                {barRows.map((r, i) => {
                    const cx = padL + slot * i + slot / 2;
                    const y = Y(r.value);
                    const n = r._labels.length;
                    // 堆叠段（count 类统一堆叠口径）：segments 自底向上堆叠，零值段不渲染；缺省为整根 service 色柱
                    const segs = (r.segments && r.segments.length)
                        ? r.segments.filter((s) => s.value > 0)
                        : [{ value: r.value, color: colorOf(r.service) }];
                    let segAcc = 0;
                    return (
                        <g
                            key={r.key}
                            onMouseEnter={() => setHover(i)}
                            onMouseLeave={() => setHover(null)}
                        >
                            {segs.map((seg, si) => {
                                const yTop = Y(segAcc + seg.value);
                                const yBottom = Y(segAcc);
                                segAcc += seg.value;
                                return (
                                    <rect
                                        key={si} x={cx - barW / 2} y={yTop} width={barW}
                                        height={Math.max(yBottom - yTop, 1.5)} rx="3"
                                        fill={seg.color}
                                        opacity={hover == null || hover === i ? 0.85 : 0.4}
                                    />
                                );
                            })}
                            <text x={cx} y={y - 5} textAnchor="middle" className="obs-chart-barlabel">{fmtBarLabel(r.value)}</text>
                            {r._labels.map((label, li) => (
                                <text
                                    key={li}
                                    x={cx}
                                    y={h - 9 - (n - 1 - li) * 13}
                                    textAnchor="middle"
                                    className={label.svc ? 'obs-chart-xlabel obs-chart-xlabel-svc' : 'obs-chart-xlabel'}
                                >
                                    {label.text}
                                </text>
                            ))}
                        </g>
                    );
                })}
            </svg>
            {active && (
                <div
                    className="obs-wfd-tip"
                    style={{ left: `${((padL + slot * hover + slot / 2) / w) * 100}%` }}
                >
                    <div className="obs-wfd-tip-title">{active.title || active.service}</div>
                    {active.tip.map((t) => (
                        <div
                            key={t.k}
                            className={t.long ? 'obs-wfd-tip-type' : undefined}
                            title={t.long ? t.v : undefined}
                        >
                            {t.k} <b>{t.v}</b>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
