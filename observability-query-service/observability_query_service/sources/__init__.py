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

"""Source 层：真实观测栈的存储客户端（Phase 1 框架）。

每个 Source 只封装「存储的 HTTP API 原语」，不做业务组装；
业务查询（run 列表、trace 组装、指标序列）属于 Phase 2，在 service 层实现。
全部基于标准库 urllib，不引入第三方依赖。

Phase 0 已实测确认的关键事实见 docs/PHASE0_FINDINGS.md。
"""

from .jaeger import JaegerSource
from .opensearch import OpenSearchSource
from .prometheus import PrometheusSource

__all__ = ["JaegerSource", "OpenSearchSource", "PrometheusSource"]
