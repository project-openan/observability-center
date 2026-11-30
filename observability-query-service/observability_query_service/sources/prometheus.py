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

"""Prometheus / Thanos Query 客户端（metric 源）。

只封装 HTTP API 原语；PromQL 的拼装与序列整形属于 Phase 2 的 service 层。

Phase 0 实测要点（详见 docs/PHASE0_FINDINGS.md）：
  - 本地栈地址 http://127.0.0.1:19090（Thanos Query）。
  - 序列名是 OTel 全名的下划线形式，Counter 带 _total 后缀，
    例如 workflow.count -> gen_ai_agent_a2at_workflow_count_total。
  - 标签只有业务维度（workflow_status/type、task_type/status、agent_name、
    service_name、job、le 等），没有 run_id —— 单 run 查询只能用
    service_name + 该 run 的时间窗圈定。
  - 本地 Prometheus 未开启 exemplar-storage，query_exemplars 现阶段返回空；
    Phase 3 下钻前需在 compose 上为 Prometheus 加
    --enable-feature=exemplar-storage。
"""

from .base import StorageError, http_json, probe

SOURCE_NAME = "metric"


class PrometheusSource:
    def __init__(self, base_url, timeout=10.0):
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout

    # ------------------------------------------------------------ 健康探测

    def health(self):
        """探测 Prometheus API 可用性（/api/v1/status/buildinfo 轻量）。"""
        return probe(SOURCE_NAME, self.base_url + "/api/v1/status/buildinfo", self.timeout)

    # ------------------------------------------------------------ 查询原语

    def query(self, promql, time_iso=None):
        """瞬时查询 /api/v1/query。time_iso 缺省为 now。"""
        params = {"query": promql}
        if time_iso:
            params["time"] = time_iso
        return self._get("/api/v1/query", params)

    def query_range(self, promql, start_iso, end_iso, step):
        """区间查询 /api/v1/query_range（step 如 "15s"、"1m"）。"""
        return self._get("/api/v1/query_range", {
            "query": promql,
            "start": start_iso,
            "end": end_iso,
            "step": step,
        })

    def series(self, match_selector, start_iso, end_iso):
        """列出匹配 selector 的序列及其标签：/api/v1/series。"""
        return self._get("/api/v1/series", {
            "match[]": match_selector,
            "start": start_iso,
            "end": end_iso,
        })

    def exemplars(self, promql, start_iso, end_iso):
        """查询 Exemplar（Phase 3 指标→Trace 下钻用；需 exemplar-storage）。"""
        return self._get("/api/v1/query_exemplars", {
            "query": promql,
            "start": start_iso,
            "end": end_iso,
        })

    # ------------------------------------------------------------ 内部

    def _get(self, path, params):
        from urllib.parse import urlencode

        url = self.base_url + path + "?" + urlencode(params)
        result = http_json(SOURCE_NAME, "GET", url, timeout=self.timeout)
        if result.get("status") != "success":
            raise StorageError(
                SOURCE_NAME, url, result.get("errorType"),
                result.get("error", "unexpected response"),
            )
        return result.get("data", {})
