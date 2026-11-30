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

"""OpenSearch 客户端（log 源 + Jaeger span 持久存储）。

只封装检索原语与索引/字段名常量；日志整形与 run 索引属于 Phase 2。

Phase 0 实测要点（详见 docs/PHASE0_FINDINGS.md）：
  - 本地栈地址 http://127.0.0.1:19200，无鉴权。
  - 日志索引 a2at-logs-v2：OTLP 形状文档，
    顶层字段 time/traceId/spanId/severityNumber/severityText/body/attributes/
    resource.attributes["service.name"]。demo 产生的日志
    time=1970（epoch 0）、attributes 为空、severityText 空、body 为纯文本——
    展示层需按 spanId 对齐时间、按 body 文本推导类别。
  - Jaeger span 索引 jaeger-jaeger-span-YYYY-MM-DD（按天滚动，跨天持久）：
    Jaeger ES 模型，字段 traceID/spanID/parentSpanID/operationName/
    startTime(微秒)/duration(微秒)/tags[{key,value}]/references/
    logs/process.serviceName。这是唯一带 parentSpanID 的数据源，
    Phase 2 组装 trace 树以此为主。
  - 索引里混有 Jaeger 自观测 span（FindTraceIDs 等），检索时必须按
    process.serviceName 或 operationName 过滤。
  - run_id 不在任何字段里；run 身份 = workflow span 的
    tags["gen_ai.agent.a2at.workflow.id"]。
"""

from .base import http_json, probe

SOURCE_NAME = "log"

LOG_INDEX = "a2at-logs-v2"
SPAN_INDEX_PATTERN = "jaeger-jaeger-span-*"

# span 文档标签里与 run 相关的关键 tag key（Phase 2 组装用）。
TAG_WORKFLOW_ID = "gen_ai.agent.a2at.workflow.id"
TAG_WORKFLOW_TYPE = "gen_ai.agent.a2at.workflow.type"
TAG_WORKFLOW_STATUS = "gen_ai.agent.a2at.workflow.status"
TAG_STEP_NAME = "gen_ai.agent.a2at.workflow.step.name"
TAG_STEP_OWNER = "gen_ai.agent.a2at.workflow.step.owner_agent"
TAG_STEP_STATUS = "gen_ai.agent.a2at.workflow.step.status"


class OpenSearchSource:
    def __init__(self, base_url, timeout=10.0):
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout

    # ------------------------------------------------------------ 健康探测

    def health(self):
        """探测集群可用性（GET / 返回集群信息，轻量）。"""
        return probe(SOURCE_NAME, self.base_url + "/", self.timeout)

    # ------------------------------------------------------------ 检索原语

    def search(self, index_pattern, query_body):
        """POST /{index}/_search。query_body 是完整 DSL body（dict）。"""
        url = "%s/%s/_search" % (self.base_url, index_pattern)
        return http_json(SOURCE_NAME, "POST", url, body=query_body, timeout=self.timeout)

    def search_spans(self, query_body):
        """在 Jaeger span 索引上检索（Phase 2 trace 组装 / run 索引）。"""
        return self.search(SPAN_INDEX_PATTERN, query_body)

    def search_logs(self, query_body):
        """在日志索引上检索（Phase 2 /logs 接口数据源）。"""
        return self.search(LOG_INDEX, query_body)
