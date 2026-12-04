import React from 'react';
import { useState } from 'react';
import { DIM_TAB_ORDER, DIM_TABS, LOG_DIM_NOTES } from '../lib/constants';
import { AttrChip, DimensionBlock } from './common';
import { AttrInspector } from '../ui/inspector';
import { LogList } from '../ui/logs';

// log 页页签顺序：协作工作流第一、A2A-T 消息第二、Agent 第三（DIM_TAB_ORDER 与 Metric 页分组区块共用）
const ORDERED_TABS = DIM_TAB_ORDER
    .map((key) => DIM_TABS.find((t) => t.key === key))
    .filter(Boolean);

export function LogTab({ task, focus = null, onClearFocus = null }) {
    const [sel, setSel] = useState(null);
    const selLog = (l) => setSel({
        kind: 'log',
        title: '日志属性',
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
                    <DimensionBlock key={t.key} label={t.label} note={LOG_DIM_NOTES[t.key]}>
                        <div className="obs-panel">
                            <div className="obs-prom-panel-head">
                                <div className="obs-prom-panel-title">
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
