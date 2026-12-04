import React from 'react';
import { AGENT_LABELS } from '../lib/constants';
import { fmtClockMs } from '../lib/format';
import { EventNameTag, SeverityBadge } from './common';

export function LogRow({ log, onSelect, selected }) {
    const attrs = log.attributes || {};
    const hasAttrs = Object.keys(attrs).length > 0;
    const rowClick = (e) => {
        e.stopPropagation();
        onSelect?.(log);
    };
    return (
        <div
            className={`obs-logline ${selected ? 'obs-logline-sel' : ''}`}
            onClick={rowClick}
            role="button"
            tabIndex={0}
            title={hasAttrs ? '点击行查看该日志的属性' : undefined}
            onKeyDown={(e) => { if (e.key === 'Enter' && hasAttrs) { e.stopPropagation(); onSelect?.(log); } }}
        >
            <span className={`obs-logline-text ${log.severity === 'ERROR' ? 'obs-log-err' : ''}`}>
                <span className="obs-logtime" title={log.tsMs && log.tsMs < Number.MAX_SAFE_INTEGER ? fmtClockMs(log.tsMs, true) : undefined}>{log.tsMs && log.tsMs < Number.MAX_SAFE_INTEGER ? fmtClockMs(log.tsMs) : '—'}</span> <SeverityBadge severity={log.severity} /> <EventNameTag name={log.name} /> — {log.body}（{AGENT_LABELS[log.service] || log.service}）
            </span>
            {hasAttrs && onSelect && (
                <button
                    type="button"
                    className="obs-log-attrbtn"
                    onClick={(e) => { e.stopPropagation(); onSelect(log); }}
                    title="在右侧查看该日志的属性"
                >
                    属性
                </button>
            )}
        </div>
    );
}

/** Log 列表：按维度（category）过滤展示日志行，行点击把日志送入右侧属性查看器；
 * 从 Trace 的 span 详情跳转过来时，上游传入按 spanID 过滤后的日志与对应空态文案。
 */

export function LogList({ logs, category, onSelect, sel, emptyText = '本任务无该类日志' }) {
    const rows = (logs || []).filter((l) => (l.category || 'message') === category);
    return (
        <div className="obs-logs">
            {rows.length ? rows.map((log, i) => (
                <LogRow
                    key={i}
                    log={log}
                    onSelect={onSelect}
                    selected={sel?.kind === 'log' && sel.logRef === log}
                />
            )) : <span className="obs-sig-none">{emptyText}</span>}
        </div>
    );
}

/** Metric 顶层页签内容：按维度子页签展示该维度的指标采样值、采集周期图表与字典。 */
