# Observability Query Service

OpenAN Portal 观测插件的查询服务：把观测栈（Prometheus/Thanos、Jaeger、OpenSearch）
的原始信号整形为前端契约（`openapi.yaml`）所需的响应。

## 前后端边界

```
前端插件 observability-center/src（React）          后端本服务（Python 标准库）
  └─ 唯一依赖：services/obs-api.js 六个接口        └─ 唯一契约：openapi.yaml + HTTP
                  └───────── HTTP (JSON) ─────────┘
```

- 前端只认 `openapi.yaml` 描述的六个接口与响应形状，不知道后端实现；
- 后端改实现、换存储、换语言都不影响前端，只要契约不变；
- **契约变更必须先改 `openapi.yaml` 并与前端同步**，这是两个团队的对接文件。

## 运行模式

| 模式 | 开启方式 | 数据来源 | 状态 |
|---|---|---|---|
| `mock`（默认） | 不设任何变量 | `dist-plugin/mock-collab-tasks.json` 录制数据集 | 全接口可用，用于前端联调/演示 |
| `storage` | `OBS_BACKEND=storage` | 真实观测栈（`sources/` 三客户端） | Phase 1：仅 `/healthz` 真实探测；五个查询接口返回 501，Phase 2 逐个实现 |

## 快速开始

```bash
# mock 模式（默认）
python -m observability_query_service

# storage 模式（对接本地观测栈）
OBS_BACKEND=storage python -m observability_query_service

curl http://127.0.0.1:8787/healthz
```

无第三方依赖，Python ≥ 3.9；本地栈在 WSL Docker（`/opt/openan-obs-stack`）内时，
Windows 主机与 WSL 内均可通过 127.0.0.1 访问各端口。

## 配置（环境变量）

| 变量 | 默认 | 说明 |
|---|---|---|
| `OBS_BACKEND` | `mock` | `mock` / `storage` |
| `OBS_HOST` / `PORT` | `127.0.0.1` / `8787` | 监听地址 |
| `OBS_DATA_FILE` | `dist-plugin/mock-collab-tasks.json` | mock 数据集路径 |
| `PROM_URL` | `http://127.0.0.1:19090` | Prometheus/Thanos Query |
| `JAEGER_URL` | `http://127.0.0.1:16686` | Jaeger Query |
| `OS_URL` | `http://127.0.0.1:19200` | OpenSearch |
| `OBS_HTTP_TIMEOUT_SEC` | `10` | 访问存储的超时 |

## 目录结构

```
openapi.yaml                    # 前后端契约（对接文件，改动需与前端同步）
observability_query_service/
  server.py                     # HTTP 入口与路由（ThreadingHTTPServer，无框架）
  service.py                    # 应用服务：mock/storage 分发；storage 查询的桩位在此
  config.py                     # 环境变量配置
  repository.py                 # mock 数据集加载
  prom_shape.py                 # mock 信号 → Prometheus 形态（前端 obs-adapter 契约）
  models/                       # mock 响应整形（workflow/trace/log/metric）
  sources/                      # 真实存储客户端（Phase 1）
    base.py                     #   统一 HTTP 调用 / StorageError / 健康探测
    prometheus.py               #   query / query_range / series / exemplars 原语
    jaeger.py                   #   services / trace_summaries / trace 原语
    opensearch.py               #   search 原语 + 索引名与 tag key 常量
docs/PHASE0_FINDINGS.md         # ★ 接手必读：实测事实与 Phase 2 工作单
scripts/phase0_*.py             # 实测验证脚本，可重跑核对
```

## 接手指南（Phase 2）

1. 先读 `docs/PHASE0_FINDINGS.md`（存储字段名、trace 形状、坑位都在里面）；
2. Phase 2 的实现点全部收敛在 `service.py`：五个方法里
   `if self.storage_mode: _not_implemented(...)` 的位置就是待替换处；
3. `sources/` 只做存储原语，业务组装（run 索引、trace 组装、PromQL 拼装）写在
   service 层，保持两层边界；
4. 改完用 `scripts/phase0_*.py` 与前端 `obs-adapter.test.mjs` 的契约对拍。

## 里程碑

| 阶段 | 内容 | 状态 |
|---|---|---|
| Phase 0 | 存储实测（标签/索引/字段名/trace 形状） | 完成，见 docs |
| Phase 1 | 框架：Source 层 + 配置 + healthz 真实探测 + 501 桩位 | 本版本 |
| Phase 2 | 五个查询接口对接真实存储 + 前端 adapter 三处适配 | 待做（接手人） |
| Phase 3 | 业务指标视图（L1–L4 聚合端点 + Exemplar 下钻） | 待做 |
