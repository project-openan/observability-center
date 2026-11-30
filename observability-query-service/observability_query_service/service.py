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

"""应用服务层：对 server 提供六个接口的实现。

两种模式（见 config.py）：
  - mock：repository（录制数据集）+ models/ + prom_shape.py，全链路可用，
    用于前端联调与离线演示。
  - storage：sources/（真实观测栈客户端）。Phase 1 只实现 /healthz 真实探测；
    五个查询接口目前抛 NotImplementedError，由 server 统一转为 501。
    Phase 2 的实现要点与 Phase 0 实测事实见 docs/PHASE0_FINDINGS.md。
"""

from .models.log import LogModel
from .models.metric import MetricModel
from .models.trace import TraceModel
from .models.workflow import WorkflowModel

# openapi HealthResponse.sources 的键是 trace/metric/log，
# Source 实例按此顺序映射（Prometheus=metric、Jaeger=trace、OpenSearch=log）。
SOURCE_KEYS = ("metric", "trace", "log")


def _not_implemented(endpoint):
    raise NotImplementedError(
        "%s: storage 模式尚未实现（Phase 2 工作项，见 docs/PHASE0_FINDINGS.md）"
        % endpoint
    )


class WorkflowQueryService:
    def __init__(self, repository=None, sources=None):
        # storage 模式：sources = {"metric": PrometheusSource, "trace": JaegerSource,
        # "log": OpenSearchSource}；mock 模式：sources=None，repository 必须提供。
        self.repository = repository
        self.sources = sources
        self.workflow_model = WorkflowModel()
        self.trace_model = TraceModel()
        self.log_model = LogModel()
        self.metric_model = MetricModel()

    @property
    def storage_mode(self):
        return self.sources is not None

    # ------------------------------------------------------------ 健康探测

    def health(self):
        if not self.storage_mode:
            statuses = {"trace": "ready", "metric": "ready", "log": "ready"}
            return {"mode": "mock", "status": "ready",
                    "sources": WorkflowModel.source_status(statuses)}
        probes = {key: self.sources[key].health() for key in SOURCE_KEYS}
        statuses = {key: probes[key]["status"] for key in SOURCE_KEYS}
        if all(status == "ready" for status in statuses.values()):
            overall = "ready"
        elif all(status == "unavailable" for status in statuses.values()):
            overall = "unavailable"
        else:
            overall = "degraded"
        return {"mode": "storage", "status": overall,
                "sources": WorkflowModel.source_status(statuses),
                "details": probes}

    # ------------------------------------------------------------ 查询接口

    def list_workflows(self, query):
        """POST /api/v1/observability/workflows。

        Phase 2 要点：JaegerSource.trace_summaries(service, 收紧时间窗) 建
        run 索引，按 workflow.id 分组（一组=一个 run），runId 取 inner
        workflow span 的 gen_ai.agent.a2at.workflow.id；aggregates/facets 在
        本层计算；cursor 按 startedAt 水位分页。
        """
        if self.storage_mode:
            _not_implemented("list_workflows")
        return self._list_workflows_mock(query)

    def get_workflow(self, run_id):
        """GET /api/v1/observability/workflows/{runId}。

        Phase 2 要点：摘要来自 run 索引；PSOP 步骤由主流程 service 的
        step.<中文名> span 属性（workflow.step.name/owner_agent/status）
        合成，替代 mock 的固定 SelfLoop。
        """
        if self.storage_mode:
            _not_implemented("get_workflow")
        task = self.repository.find(run_id)
        return None if task is None else self.workflow_model.detail(task)

    def get_trace(self, run_id, query):
        """POST /api/v1/observability/workflows/{runId}/trace。

        Phase 2 要点：以 OpenSearch span 文档为主源（唯一含 parentSpanID），
        组装 OTLP resourceSpans；v3 trace 详情缺 references 不可用于建树。
        注意 outer workflow span 的 workflow.status 恒为 running，
        树根状态取 inner workflow span。
        """
        if self.storage_mode:
            _not_implemented("get_trace")
        task = self.repository.find(run_id)
        return None if task is None else self.trace_model.from_task(task, query)

    def get_logs(self, run_id, query):
        """POST /api/v1/observability/workflows/{runId}/logs。

        Phase 2 要点：a2at-logs-v2 按 traceId 检索；demo 日志 time=1970、
        attributes 为空、severityText 空，body 为纯文本——返回 OTLP
        LogRecord 时保留原始值，前端已有 span 对齐与类别推导兜底。
        """
        if self.storage_mode:
            _not_implemented("get_logs")
        task = self.repository.find(run_id)
        return None if task is None else self.log_model.from_task(task, query)

    def get_metrics(self, run_id, query):
        """POST /api/v1/observability/workflows/{runId}/metrics。

        Phase 2 要点：Prometheus 按 service_name + run 时间窗出序列
        （没有 run_id 标签），counter/histogram 返回 increase(...) 使前端
        avg=Σsum/Σcount 的算法语义成立；13 个映射基名中
        authorization×2 / notification / streaming 四项本地栈未产生，
        标记缺失而非造数。
        """
        if self.storage_mode:
            _not_implemented("get_metrics")
        task = self.repository.find(run_id)
        if task is None:
            return None
        return self.metric_model.from_task(
            task,
            query,
            self.repository.collection(),
            self.repository.charts(),
        )

    def get_metrics_prom(self, run_id, query):
        """get_metrics 的 Prometheus 形态变体（前端 obs-adapter 契约）。"""
        if self.storage_mode:
            _not_implemented("get_metrics_prom")
        task = self.repository.find(run_id)
        if task is None:
            return None
        response = self.metric_model.from_task(
            task,
            query,
            self.repository.collection(),
            None,
        )
        from .prom_shape import convert_signals

        response["signals"] = convert_signals(task, task.get("signals") or [])
        response["charts"] = None  # 前端 buildCharts 从 series 自行生成
        return response

    # ------------------------------------------------------------ mock 路径

    def _list_workflows_mock(self, query):
        tasks = self.repository.tasks
        if query.get("from"):
            tasks = [task for task in tasks if task["startedAt"] >= query["from"]]
        if query.get("to"):
            tasks = [task for task in tasks if task["startedAt"] <= query["to"]]
        if query.get("status") and query["status"] != "all":
            tasks = [task for task in tasks if task["status"] == query["status"]]
        if query.get("workflowType"):
            tasks = [task for task in tasks if self.workflow_model.type(task) == query["workflowType"]]
        if query.get("keyword"):
            keyword = query["keyword"].lower()
            tasks = [
                task
                for task in tasks
                if any(keyword in str(value).lower() for value in self.workflow_model.summary(task).values())
            ]

        tasks = self._sort_workflows_mock(tasks, query)
        limit = min(max(int(query.get("limit", 20)), 1), 100)
        page = tasks[:limit]
        statuses = {"trace": "ready", "metric": "ready", "log": "ready"}
        return {
            "items": [self.workflow_model.summary(task) for task in page],
            "nextCursor": None if len(tasks) <= limit else page[-1]["runId"],
            "aggregates": self.workflow_model.aggregates(tasks),
            "facets": {"workflowTypes": self.workflow_model.workflow_type_facets(tasks)},
            "meta": {
                "dataset": "observability-workflows",
                "source": "mock-adapter",
                "generatedAt": self.repository.generated_at(),
            },
            "partial": False,
            "sourceStatus": WorkflowModel.source_status(statuses),
        }

    def _sort_workflows_mock(self, tasks, query):
        sort = query.get("sort", "startedAt")
        reverse = query.get("order", "desc") == "desc"
        if sort == "durationMs":
            return sorted(tasks, key=lambda task: task["durationMs"], reverse=reverse)
        return sorted(tasks, key=lambda task: task["startedAt"], reverse=reverse)
