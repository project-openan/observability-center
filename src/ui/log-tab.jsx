import React, { useState } from 'react';
import { DIM_NOTES, DIM_TABS, LOG_TITLES } from '../lib/constants';
import { AttrChip } from '../ui/common';
import { AttrInspector } from '../ui/inspector';
import { LogList } from '../ui/logs';
import { DimensionBlock } from '../views/task-detail';

// log 页页签顺序：协作工作流第一、A2A-T 消息第二（仅本页生效，不影响指标页的筛选顺序）
const LOG_TAB_ORDER = ['workflow', 'message', 'agent'];
const ORDERED_TABS = LOG_TAB_ORDER
    .map((key) => DIM_TABS.find((t) => t.key === key))
    .filter(Boolean);

export function LogTab({ task, focus = null, onClearFocus = null }) {
    const [sel, setSel] = useState(null);
    const selLog = (l) => setSel({
        kind: 'log',
        title: `日志属性 · ${l.name}`,
        id: l.spanID || l.name,
        attrs: l.attributes || {},
        logRef: l,
    });
    // 从 Trace 的 span 详情跳转过来时：按 spanID 筛选，三个维度区块只展示该 Span 的日志
    const spanFilter = focus?.spanID || null;
    const logs = spanFilter ? (task.logs || []).filter((l) => l.spanID === spanFilter) : task.logs;
    const emptyText = spanFilter ? '该 Span 无此类日志' : '本任务无该类日志';
    return (
        <div className="obs-split">
            <div className="obs-split-left">
                {spanFilter && (
                    <div className="obs-attr-row obs-attr-row-note">
                        <span className="obs-attr-row-label">筛选：</span>
                        <AttrChip k="spanID" v={spanFilter} />
                        <AttrChip k="日志数" v={`${(logs || []).length} 条`} />
                        {onClearFocus && (
                            <button
                                type="button"
                                className="obs-btn"
                                onClick={onClearFocus}
                                title="清除 spanID 筛选，展示该任务的全部日志"
                            >
                                清除筛选
                            </button>
                        )}
                    </div>
                )}
                {ORDERED_TABS.map((t) => (
                    <DimensionBlock key={t.key} label={t.label} note={DIM_NOTES[t.key]}>
                        <div className="obs-panel">
                            <div className="obs-prom-panel-head">
                                <div className="obs-prom-panel-title">
                                    <span className="obs-prom-expr">{LOG_TITLES[t.key] || t.key}</span>
                                    <span className="obs-prom-panel-sub">索引 a2at-logs-v2 · Data Prepper → OpenSearch</span>
                                </div>
                            </div>
                            <LogList
                                logs={logs}
                                category={t.key}
                                onSelect={selLog}
                                sel={sel}
                                emptyText={emptyText}
                            />
                        </div>
                    </DimensionBlock>
                ))}
            </div>
            <AttrInspector sel={sel} />
        </div>
    );
}

/* ======================= Metric 页签（Prometheus 式信息架构，系统现有样式） ======================= */

/** Prometheus 式折线：x 轴三刻度 + 当前任务时间带（样式与系统一致）。 */
