import React, { useEffect, useRef, useState } from 'react';
import { IdChip, KindBadge, EventNameTag, SeverityBadge, StatusPill } from '../ui/common';
import { SPAN_KIND_NAMES } from '../lib/constants';
import { fmtClockMs, fmtMs, fmtTime } from '../lib/format';
import {
    TOKEN_ATTR_INPUT,
    TOKEN_ATTR_OUTPUT,
    TOKEN_ATTR_MODEL,
    hasTokenUsage,
    getTokenTotal,
    isTokenCardKey,
} from '../lib/token-attrs';

// Body 折叠阈值(px)，与 index.css 中 .obs-logbody-clip 的 max-height 保持一致
const BODY_COLLAPSE_MAX_PX = 200;

/** body 展示文本：内容为合法 JSON 对象/数组时按 2 空格缩进美化，否则原样展示。 */
function formatLogBody(raw) {
    try {
        const v = JSON.parse(raw);
        if (v && typeof v === 'object') return JSON.stringify(v, null, 2);
    } catch (e) { /* 非 JSON：原样展示 */ }
    return raw;
}

function TokenUsageCard({ attrs }) {
    const inputTokens = attrs[TOKEN_ATTR_INPUT];
    const outputTokens = attrs[TOKEN_ATTR_OUTPUT];
    const model = attrs[TOKEN_ATTR_MODEL];
    const total = getTokenTotal(attrs);
    return (
        <div className="obs-token-card">
            <div className="obs-token-card-head">
                <span className="obs-token-card-title">LLM Token Usage</span>
                {model && <span className="obs-token-card-model">{model}</span>}
            </div>
            <div className="obs-token-card-body">
                <div className="obs-token-stat">
                    <span className="obs-token-stat-label">Input Tokens</span>
                    <span className="obs-token-stat-value obs-token-stat-input">{inputTokens != null ? inputTokens : '—'}</span>
                </div>
                <div className="obs-token-stat">
                    <span className="obs-token-stat-label">Output Tokens</span>
                    <span className="obs-token-stat-value obs-token-stat-output">{outputTokens != null ? outputTokens : '—'}</span>
                </div>
                <div className="obs-token-stat">
                    <span className="obs-token-stat-label">Total</span>
                    <span className="obs-token-stat-value obs-token-stat-total">{(inputTokens != null || outputTokens != null) ? total : '—'}</span>
                </div>
            </div>
        </div>
    );
}

export function AttrInspector({ sel, onJumpToLog = null }) {
    const attrs = sel?.attrs || {};
    const keys = Object.keys(attrs).sort();
    const showCard = hasTokenUsage(attrs);
    const otherKeys = keys.filter((k) => !(showCard && isTokenCardKey(k)));
    const spanRef = sel?.kind === 'span' ? sel.spanRef : null;
    const logRef = sel?.kind === 'log' ? sel.logRef : null;
    const spanLogs = sel?.kind === 'span' ? (sel.spanLogs || []) : [];
    const kindName = spanRef ? (SPAN_KIND_NAMES[spanRef.kind] || spanRef.kind || 'Internal') : null;
    const startAbs = spanRef && sel.traceStartISO
        ? new Date(Date.parse(sel.traceStartISO) + (spanRef.startOffsetMs || 0))
        : null;
    const logBody = sel?.kind === 'log' ? sel.logRef?.body : null;
    const bodyText = logBody ? formatLogBody(String(logBody)) : '';
    const bodyRef = useRef(null);
    const [bodyOpen, setBodyOpen] = useState(false);
    const [bodyOverflow, setBodyOverflow] = useState(false);
    useEffect(() => {
        // 切换日志时回到收起态；内容高度超过折叠阈值才显示展开按钮
        setBodyOpen(false);
        setBodyOverflow(!!bodyRef.current && bodyRef.current.scrollHeight > BODY_COLLAPSE_MAX_PX);
    }, [bodyText]);
    return (
        <div className="obs-panel obs-attrinspector">
            <div className="obs-prom-panel-head">
                <div className="obs-prom-panel-title">
                    <span className="obs-prom-expr">{sel?.title || '属性查看器'}</span>
                    <span className="obs-prom-panel-sub">
                        {sel ? '属性明细（属性名 / 值）' : '点击左侧 Span 行或日志行的「属性」在此查看属性明细'}
                    </span>
                </div>
                {sel?.kind === 'span' && sel?.id && <IdChip id={sel.id} prefix={'spanID'} tone="indigo" />}
            </div>
            {logRef && (
                /* 日志元信息框：列表行字段 + 绝对观测时间；spanID 复用 IdChip 点击复制 */
                <div className="obs-logmeta">
                    <div className="obs-spanmeta-item">
                        <span className="obs-spanmeta-k">spanID</span>
                        <span className="obs-spanmeta-v"><IdChip id={logRef.spanID} tone="blue" /></span>
                    </div>
                    <div className="obs-spanmeta-item">
                        <span className="obs-spanmeta-k">事件名</span>
                        <span className="obs-spanmeta-v"><EventNameTag name={logRef.name} /></span>
                    </div>
                    <div className="obs-spanmeta-item">
                        <span className="obs-spanmeta-k">级别</span>
                        <span className="obs-spanmeta-v"><SeverityBadge severity={logRef.severity} /></span>
                    </div>
                    <div className="obs-spanmeta-item">
                        <span className="obs-spanmeta-k">观测时间</span>
                        <span className="obs-spanmeta-v">
                            {logRef.tsMs && logRef.tsMs < Number.MAX_SAFE_INTEGER ? fmtClockMs(logRef.tsMs, true) : '—'}
                        </span>
                    </div>
                </div>
            )}
            {spanRef && (
                <div className="obs-spanmeta">
                    <div className="obs-spanmeta-item">
                        <span className="obs-spanmeta-k">本span用时</span>
                        <span className="obs-spanmeta-v">{fmtMs(spanRef.durationMs)}</span>
                    </div>
                    <div className="obs-spanmeta-item">
                        <span className="obs-spanmeta-k">总用时占比</span>
                        <span className="obs-spanmeta-v">
                            {spanRef.durationMs == null ? '—' : `${Math.round((spanRef.durationMs / (sel.totalMs || 1)) * 100)}%`}
                        </span>
                    </div>
                    <div className="obs-spanmeta-item">
                        <span className="obs-spanmeta-k">执行时刻</span>
                        <span className="obs-spanmeta-v">
                            {startAbs ? `${fmtTime(startAbs)}（+${spanRef.startOffsetMs || 0} ms）` : `+${spanRef.startOffsetMs || 0} ms`}
                        </span>
                    </div>
                    <div className="obs-spanmeta-item">
                        <span className="obs-spanmeta-k">类型</span>
                        <span className="obs-spanmeta-v"><KindBadge kind={spanRef.kind} />{kindName}</span>
                    </div>
                    <div className="obs-spanmeta-item">
                        <span className="obs-spanmeta-k">状态</span>
                        <span className="obs-spanmeta-v"><StatusPill status={spanRef.status} /></span>
                    </div>
                </div>
            )}
            {spanRef && spanLogs.length > 0 && (
                <div className="obs-spanlogs">
                    <div className="obs-prom-panel-head">
                        <div className="obs-prom-panel-title">
                            <span className="obs-prom-expr">关联日志 · {spanLogs.length} 条</span>
                            <span className="obs-prom-panel-sub">
                                {onJumpToLog ? '点击「查看全部日志」在 Log 页按 spanID 筛选该 Span 的全部日志' : 'log.spanID ↔ span.spanID 关联'}
                            </span>
                        </div>
                        {onJumpToLog && (
                            <button
                                type="button"
                                className="obs-btn"
                                onClick={() => onJumpToLog(spanRef)}
                                title="在 Log 页按 spanID 筛选展示该 Span 的全部日志"
                            >
                                查看全部日志
                            </button>
                        )}
                    </div>
                    <table className="obs-ops-table">
                        <thead><tr><th>级别</th><th>内容</th></tr></thead>
                        <tbody>
                            {spanLogs.map((l, i) => (
                                <tr key={i}>
                                    <td><SeverityBadge severity={l.severity} /></td>
                                    <td className="obs-spanlogs-body" title={l.body}><EventNameTag name={l.name} /> {String(l.body).slice(0, 60)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {sel && showCard && <TokenUsageCard attrs={attrs} />}
            {sel && otherKeys.length > 0 && (
                <table className="obs-ops-table obs-span-attrtable">
                    <thead><tr><th>属性</th><th>值</th></tr></thead>
                    <tbody>
                        {otherKeys.map((k) => (
                            <tr key={k}>
                                <td className="obs-prom-mono">{k}</td>
                                <td>{String(attrs[k])}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
            {sel && keys.length === 0 && <span className="obs-sig-none">该记录无属性</span>}
            {sel?.kind === 'log' && bodyText && (
                <div className="obs-logbody">
                    <div className="obs-prom-panel-title">
                        <span className="obs-prom-expr">Body</span>
                    </div>
                    <div className={bodyOpen ? 'obs-logbody-clip obs-logbody-clip-open' : 'obs-logbody-clip'}>
                        <pre ref={bodyRef} className="obs-logbody-text">{bodyText}</pre>
                    </div>
                    {bodyOverflow && (
                        <button
                            type="button"
                            className="obs-btn obs-logbody-toggle"
                            onClick={() => setBodyOpen((v) => !v)}
                        >
                            {bodyOpen ? '收起' : '展开'}
                        </button>
                    )}
                </div>
            )}
            {!sel && <span className="obs-sig-none">未选择属性对象</span>}
        </div>
    );
}

/** Trace 顶层页签内容：Span 挂接树（父子嵌套 + 关联日志）。 */
