# Phase 0 实测事实（后端接手必读）

以下全部结论来自对本地观测栈（WSL Docker `/opt/openan-obs-stack`，2026-11-30）的实测，
验证脚本在 `scripts/phase0_*.py`，可随时重跑核对。Phase 2 实现前先读本文，避免重新踩坑。

## 1. 存储端口与角色

| 源 | 地址 | 角色 |
|---|---|---|
| Prometheus/Thanos Query | http://127.0.0.1:19090 | Metric（保留 48h） |
| Jaeger Query | http://127.0.0.1:16686 | trace 摘要检索（数据持久在 OpenSearch） |
| OpenSearch | http://127.0.0.1:19200 | log（`a2at-logs-v2`）+ Jaeger span 持久存储（`jaeger-jaeger-span-*`） |
| OTLP Collector | http://127.0.0.1:14317 | 入口，与查询无关 |

## 2. Prometheus

- 23 个序列 = 9 个指标基名（OTel 名 → 下划线 Prom 名，Counter 带 `_total`）：
  `workflow/task/step/substep` 的 `count+duration`、`negotiation` 的 `count+rounds`、
  `gen_ai.client.operation.duration`。
- **13 个映射基名中 4 个不存在**（demo 未产生）：`authorization.preauthorize.count/duration`、
  `notification.count`、`a2a.streaming.duration`。缺的标记 missing，不造数。
- 标签只有业务维度：`workflow_status/type`、`task_type/status`、`agent_name`、
  `negotiation_id/result`、`substep_status`、`workflow_step_status`、`service_name`、`job`、`le`。
- **没有 run_id 标签**：单 run 查询只能 `service_name` + 该 run 的时间窗圈定。
- 本地 Prometheus **未开启 exemplar-storage**（`enable-feature` 为空）；
  Phase 3 指标→Trace 下钻前需在 compose 中加 `--enable-feature=exemplar-storage`。
- 无 token 序列（L4 层无数据）。

## 3. OpenSearch

- 日志索引 `a2at-logs-v2`：OTLP 形状。顶层字段
  `time / traceId / spanId / severityNumber / severityText / body / attributes(KeyValue[]) /
  resource.attributes["service.name"]`。
  demo 日志特征：`time=1970-01-01`（epoch 0）、`attributes=[]`、`severityText` 空、
  `body` 为纯文本（如 `workflow started` / `step started` / `MockAgent completed …`）。
  展示层按 spanId 对齐时间、按 body 文本推导类别；每 trace 24 条。
- Jaeger span 索引 `jaeger-jaeger-span-YYYY-MM-DD`（按天滚动，实测跨 11-22 至今持久）：
  Jaeger ES 模型，字段 `traceID / spanID / parentSpanID / operationName /
  startTime(微秒) / duration(微秒) / tags[{key,value}] / references / logs /
  process.serviceName`。
  **这是唯一含 parentSpanID 的数据源**，trace 树组装以它为主源。
- 混入 Jaeger 自观测 span（`FindTraceIDs`、`/api/v3/traces` 等），检索必须按
  `process.serviceName` 或 `operationName` 过滤。
- workflow/step span 的关键 tag key（`sources/opensearch.py` 已定义常量）：
  `gen_ai.agent.a2at.workflow.id / .type / .status`、
  `gen_ai.agent.a2at.workflow.step.name / .owner_agent / .status`、
  `gen_ai.agent.a2a.task_id / .operation.name`、`gen_ai.agent.name`。

## 4. Jaeger Query API（v3）

- `GET /api/v3/trace-summaries?query.serviceName=…&query.startTimeMin=…&query.startTimeMax=…`
  → run 列表的理想来源：每项含
  `traceId / rootServiceName / rootOperationName / spanCount /
  minStartTimeUnixNano / maxEndTimeUnixNano / services[]`。
  **字段名是 `traceId`（小写 d）**，坑过一次。
- `GET /api/v3/traces/{traceId}` 可用，但 v3 JSON 不返回
  **references（父子链）、events、links**；span 字段为
  `traceId/spanId/name/kind/startTimeUnixNano/endTimeUnixNano/attributes/status/flags`。
- `query.attributes` 过滤对 run_id 无意义（span 属性里没有 run_id）。

## 5. Trace 形状（正确基线，run-002 实测）

一次成功的 demo run = **1 条 trace、24 spans、单一 service
`complaint-demo-success`**，父链完整：

```
workflow (outer, status=running)                    ← 根，进程退出时未关闭，状态勿用
  └─ workflow (inner, status=completed)             ← PSOP 执行，run 状态以它为准
       ├─ step.投诉受理   ─ SendMessage(client,kind=3) → SendMessage(server,kind=2)
       ├─ step.投诉识别   ─ 同上成对
       ├─ step.定界定位   ─ 同上成对
       ├─ step.检索传输智能体 ─ 同上成对
       ├─ step.投诉诊断处置 ─ client→server→client×2(并发)→server×2   ← West/East 内嵌 4 层
       └─ step.投诉报结   ─ 同上成对
```

- **run 身份**：span 属性 `gen_ai.agent.a2at.workflow.id`（执行实例 ID，如
  `1d4c367d-…-waimo`）；demo 的 RunId（`complaint-YYYYMMDD-NNN`）不存在于任何存储。
- 同一 workflow.id 重复执行会出现多条同构成 trace——run 索引必须按
  workflow.id 分组（一组 = 一个 run），检索窗口按 run 收紧。
  反面教材：run-001 验收时宽时间窗混入另一次执行，verify-storage 报 found 2。
- Transport→West/East 诊断没有独立子流程 workflow/step span，
  以 SendMessage 链内嵌在主 trace（前端无需"跨 service 委托"启发式）。

## 6. 前端契约要点（改动会影响 `observability-center/src/services/obs-adapter.js`）

- adapter 现按 `a2at.workflow` / `a2at.step.X` 名称建树——真实 span 名是
  `workflow` / `step.<中文名>` / `SendMessage`，**adapter 必须改**（Phase 2 前端项）。
- 日志类别：adapter 按 attributes.step/agent/skill 推导，真实日志 attributes 为空，
  需改为按 body 文本推导。
- `metric-map.js` NAME_TO_BASE 已与服务端 `prom_shape.py` 对齐（13 项）；
  目录里的 `gen_ai.client.token.usage`、`authorization.execute.count` 无映射且无数据。

## 7. Phase 2 各接口实现要点（接手工作单）

| 接口 | 实现路径 |
|---|---|
| `list_workflows` | `JaegerSource.trace_summaries`（收紧窗口）→ 按 workflow.id 分组建 run 索引；status 取 inner workflow `workflow.status`；aggregates/facets 本层算；cursor 按 startedAt 水位真分页 |
| `get_workflow` | 摘要来自 run 索引；PSOP 步骤由 `step.<中文名>` span 的 step.name/owner_agent/status 属性合成 |
| `get_trace` | 主源 `OpenSearchSource.search_spans`（有 parentSpanID），转 OTLP resourceSpans；run 对应多条 trace 时按时间合并或返回主 trace |
| `get_logs` | `a2at-logs-v2` 按 traceId term 检索 → OTLP LogRecord |
| `get_metrics` | `PrometheusSource.query_range` 按 `service_name` + run 窗口出 `increase(...)` 序列（counter/histogram），gauge 原值；缺的 4 信号标 missing |
| 桩位 | service.py 中 `if self.storage_mode: _not_implemented(...)` 处替换 |

## 8. 验证脚本

| 脚本 | 用途 |
|---|---|
| `scripts/phase0_storage_probe.py` | 三存储连通性、序列名/标签、索引清单、v3 检索 |
| `scripts/phase0b_trace_shape.py` | v3/OS 字段名、真实 trace 形状、日志属性分布 |
| `scripts/phase0c_new_run.py` | run-002 trace 检索 + OS 父子链验证 |
| `scripts/phase0d_window_spans.py` | 时间窗内全量 span（验证 1 run = 1 trace） |
| `scripts/phase0e_old_traces.py` | run-001 两条 trace 构成对比（宽窗误伤实证） |
