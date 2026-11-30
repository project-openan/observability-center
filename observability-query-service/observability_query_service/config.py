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

"""运行配置：全部来自环境变量，无第三方依赖。

两种运行模式：
  - mock（默认）：数据来自 dist-plugin/mock-collab-tasks.json 录制数据集，
    无任何外部依赖，用于前端联调与离线演示。
  - storage：对接真实观测栈（Prometheus/Thanos、Jaeger、OpenSearch），
    由 OBS_BACKEND=storage 开启。Phase 1 仅提供 Source 层与 /healthz 真实探测；
    各查询接口在 storage 模式下返回 501 NOT_IMPLEMENTED，等待 Phase 2 实现。
"""

import os
from dataclasses import dataclass

BACKEND_MOCK = "mock"
BACKEND_STORAGE = "storage"

# Phase 0 实测确认的本地栈默认端口（WSL Docker /opt/openan-obs-stack）。
DEFAULT_PROM_URL = "http://127.0.0.1:19090"
DEFAULT_JAEGER_URL = "http://127.0.0.1:16686"
DEFAULT_OS_URL = "http://127.0.0.1:19200"

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8787
DEFAULT_DATA_FILE = "dist-plugin/mock-collab-tasks.json"
DEFAULT_TIMEOUT_SEC = 10.0


@dataclass(frozen=True)
class Config:
    host: str
    port: int
    backend: str
    data_file: str
    prom_url: str
    jaeger_url: str
    os_url: str
    timeout_sec: float

    @property
    def storage_mode(self):
        return self.backend == BACKEND_STORAGE


def load_config(environ=None):
    env = environ if environ is not None else os.environ
    backend = (env.get("OBS_BACKEND") or BACKEND_MOCK).strip().lower()
    if backend not in (BACKEND_MOCK, BACKEND_STORAGE):
        raise ValueError(
            "OBS_BACKEND 必须是 mock 或 storage，当前值：%r" % (env.get("OBS_BACKEND"),)
        )
    return Config(
        host=env.get("OBS_HOST") or DEFAULT_HOST,
        port=int(env.get("PORT") or DEFAULT_PORT),
        backend=backend,
        data_file=env.get("OBS_DATA_FILE") or DEFAULT_DATA_FILE,
        prom_url=(env.get("PROM_URL") or DEFAULT_PROM_URL).rstrip("/"),
        jaeger_url=(env.get("JAEGER_URL") or DEFAULT_JAEGER_URL).rstrip("/"),
        os_url=(env.get("OS_URL") or DEFAULT_OS_URL).rstrip("/"),
        timeout_sec=float(env.get("OBS_HTTP_TIMEOUT_SEC") or DEFAULT_TIMEOUT_SEC),
    )
