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

"""Jaeger Query 客户端（trace 源）。

只封装 HTTP API 原语；run 列表与 trace 组装属于 Phase 2 的 service 层。

Phase 0 实测要点（详见 docs/PHASE0_FINDINGS.md）：
  - 本地栈地址 http://127.0.0.1:16686，使用 v3 API（/api/v3/...）。
  - trace-summaries（serviceName + 起止时间）是 run 列表的理想来源：
    一次返回 traceId / rootServiceName / rootOperationName / spanCount /
    min·maxStartTimeUnixNano / services，字段名是小写 "traceId"。
  - v3 trace 详情不返回 references（父子链）、events、links；
    组装 span 树必须改用 OpenSearch 的 jaeger span 文档（有 parentSpanID）。
  - span 属性与标签里没有 run_id；一个 run 的身份用
    workflow span 属性 gen_ai.agent.a2at.workflow.id（执行实例 ID）表达。
  - 已知异常：宽时间窗内若混入另一次 demo 执行会返回多条同构成 trace
    （run-001 的 found 2 即此原因），检索窗口必须按 run 收紧或按
    workflow.id 分组去重。
"""

from .base import http_json, probe

SOURCE_NAME = "trace"

QUERY_SUMMARIES = "/api/v3/trace-summaries"
QUERY_TRACE = "/api/v3/traces/"


class JaegerSource:
    def __init__(self, base_url, timeout=10.0):
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout

    # ------------------------------------------------------------ 健康探测

    def health(self):
        """探测 Jaeger Query 可用性（/api/v3/services 轻量）。"""
        return probe(SOURCE_NAME, self.base_url + "/api/v3/services", self.timeout)

    # ------------------------------------------------------------ 查询原语

    def services(self):
        """服务列表：/api/v3/services -> {"services": [...]}。"""
        return http_json(SOURCE_NAME, "GET", self.base_url + "/api/v3/services",
                         timeout=self.timeout)

    def trace_summaries(self, service_name, start_min_iso, start_max_iso):
        """按服务与时间窗检索 trace 摘要（run 列表数据源）。

        返回 v3 原始 summaries：每项含
        traceId / rootServiceName / rootOperationName / spanCount /
        minStartTimeUnixNano / maxEndTimeUnixNano / services[]。
        """
        from urllib.parse import urlencode

        params = urlencode({
            "query.serviceName": service_name,
            "query.startTimeMin": start_min_iso,
            "query.startTimeMax": start_max_iso,
        })
        url = self.base_url + QUERY_SUMMARIES + "?" + params
        result = http_json(SOURCE_NAME, "GET", url, timeout=self.timeout)
        return result.get("summaries", [])

    def trace(self, trace_id):
        """v3 trace 详情：span 有 name/attributes/status，但无 references。"""
        url = self.base_url + QUERY_TRACE + trace_id
        result = http_json(SOURCE_NAME, "GET", url, timeout=self.timeout)
        return result.get("result", {})
