# Copyright (c) 2026 Huawei Technologies Co., Ltd.
# All Rights Reserved.
#
# SPDX-License-Identifier: Apache-2.0
#
#    Licensed under the Apache License, Version 2.0 (the "License"); you may
#    not use this file except in compliance with the License. You may obtain
#    a copy of the License at
#
#         http://www.apache.org/licenses/LICENSE-2.0
#
#    Unless required by applicable law or agreed to in writing, software
#    distributed under the License is distributed on an "AS IS" BASIS, WITHOUT
#    WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. See the
#    License for the specific language governing permissions and limitations
#    under the License.

"""把 mock 数据集的 task.signals（OTel 单点形状）转换为 Prometheus 形态。

前端 obs-adapter.js 的契约（buildSignals / buildCharts）：
  signals[] = { metric: <Prom 序列名（基名或 _bucket/_sum/_count/_total 分片）>,
                name: <OTel 名>, unit, series: [ { metric: {__name__, le?, labels…},
                values: [[epoch 秒, "字符串值"], …] } ] }
  - histogram：按 _bucket/_sum/_count 三件套分片，le 累积桶；
  - counter：`_total` 后缀；
  - gauge：无后缀。
单个样本（无时间序列）退化为两个时间点：任务开始（0）与结束（观测值）。
基名映射与前端 src/services/metric-map.js 的 NAME_TO_BASE 保持一致。
"""

from datetime import datetime, timezone

NAME_TO_BASE = {
    "gen_ai.agent.a2at.workflow.duration": "gen_ai_agent_a2at_workflow_duration_milliseconds",
    "gen_ai.agent.a2at.workflow.count": "gen_ai_agent_a2at_workflow_count_total",
    "gen_ai.agent.a2at.task.duration": "gen_ai_agent_a2at_task_duration_milliseconds",
    "gen_ai.agent.a2at.task.count": "gen_ai_agent_a2at_task_count_total",
    "gen_ai.agent.a2at.step.duration": "gen_ai_agent_a2at_step_duration_milliseconds",
    "gen_ai.agent.a2at.substep.duration": "gen_ai_agent_a2at_substep_duration_milliseconds",
    "gen_ai.agent.a2at.authorization.preauthorize.count": "gen_ai_agent_a2at_authorization_preauthorize_count_total",
    "gen_ai.agent.a2at.authorization.preauthorize.duration": "gen_ai_agent_a2at_authorization_preauthorize_duration_milliseconds",
    "gen_ai.agent.a2at.notification.count": "gen_ai_agent_a2at_notification_count_total",
    "gen_ai.agent.a2at.negotiation.count": "gen_ai_agent_a2at_negotiation_count_total",
    "gen_ai.agent.a2at.negotiation.rounds": "gen_ai_agent_a2at_negotiation_rounds",
    "gen_ai.agent.a2a.streaming.duration": "gen_ai_agent_a2a_streaming_duration_milliseconds",
    "gen_ai.client.operation.duration": "gen_ai_client_operation_duration_seconds",
}

MS_LE = ["10", "25", "50", "100", "250", "500", "1000", "2500", "5000", "10000", "+Inf"]
S_LE = ["0.01", "0.025", "0.05", "0.1", "0.25", "0.5", "1", "2.5", "5", "10", "+Inf"]


def _base_of(otel_name):
    return NAME_TO_BASE.get(otel_name) or otel_name.replace(".", "_")


def _kind_of(base):
    if base.endswith("_total"):
        return "counter"
    if base.endswith("_milliseconds") or base.endswith("_seconds"):
        return "histogram"
    return "gauge"


def _buckets_for(base):
    return S_LE if base.endswith("_seconds") else MS_LE


def _parse_epoch(iso):
    try:
        return datetime.fromisoformat(str(iso).replace("Z", "+00:00")).timestamp()
    except (ValueError, TypeError):
        return None


def _value_in_bucket(le_str, value):
    if le_str in ("+Inf", "Inf"):
        return True
    try:
        return value <= float(le_str)
    except ValueError:
        return False


def _prom_series(name, labels, values):
    metric = {"__name__": name}
    metric.update(labels or {})
    return {"metric": metric, "values": values}


def convert_signals(task, raw_signals):
    """把 task.signals（OTel 单点）转换为前端期望的 Prometheus 形态序列。"""
    t1 = _parse_epoch(task.get("startedAt"))
    duration_s = (task.get("durationMs") or 0) / 1000.0
    t2 = (t1 + duration_s) if t1 is not None else None
    if t1 is None or t2 is None:
        now = datetime.now(timezone.utc).timestamp()
        t1, t2 = now - 60, now

    out = []
    for sg in raw_signals or []:
        otel_name = sg.get("metric")
        unit = sg.get("unit") or ""
        base = _base_of(otel_name)
        kind = _kind_of(base)
        buckets = _buckets_for(base)

        for sample in sg.get("samples") or []:
            value = sample.get("value")
            if value is None:
                continue
            labels = {k: str(v) for k, v in (sample.get("attributes") or {}).items()}
            v_num = float(value)

            if kind == "counter":
                series = [_prom_series(base, labels, [[t1, "0"], [t2, str(v_num)]])]
                out.append({"metric": base, "name": otel_name, "unit": unit, "series": series})

            elif kind == "histogram":
                le_list = buckets[:-1]  # 最后一个是 +Inf
                for le in le_list + ["+Inf"]:
                    cum = 1 if _value_in_bucket(le, v_num) else 0
                    series = [_prom_series(
                        base + "_bucket",
                        {**labels, "le": le},
                        [[t1, "0"], [t2, str(cum)]],
                    )]
                    out.append({"metric": base + "_bucket", "name": otel_name, "unit": unit, "series": series})
                out.append({"metric": base + "_sum", "name": otel_name, "unit": unit,
                            "series": [_prom_series(base + "_sum", labels, [[t1, "0"], [t2, str(v_num)]])]})
                out.append({"metric": base + "_count", "name": otel_name, "unit": unit,
                            "series": [_prom_series(base + "_count", labels, [[t1, "0"], [t2, "1"]])]})

            else:  # gauge
                series = [_prom_series(base, labels, [[t1, str(v_num)], [t2, str(v_num)]])]
                out.append({"metric": base, "name": otel_name, "unit": unit, "series": series})
    return out
