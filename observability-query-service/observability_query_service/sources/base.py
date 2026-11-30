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

"""Source 层公共部分：统一 HTTP 调用、错误类型与健康探测结果。"""

import json
import time
import urllib.error
import urllib.request


class StorageError(Exception):
    """某个存储源调用失败（网络错误或非 2xx）。"""

    def __init__(self, source, url, status=None, detail=""):
        super().__init__("[%s] %s -> %s %s" % (source, url, status, detail))
        self.source = source
        self.url = url
        self.status = status
        self.detail = detail


def http_json(source, method, url, body=None, timeout=10.0):
    """发起 JSON HTTP 请求，返回解析后的 dict；失败抛 StorageError。

    - body 为 dict/None；响应必须是合法 JSON。
    - 非法 JSON、非 2xx、网络异常统一转为 StorageError。
    """
    data = None
    headers = {"Accept": "application/json"}
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            payload = resp.read().decode("utf-8")
        return json.loads(payload)
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")[:500]
        raise StorageError(source, url, exc.code, detail) from exc
    except Exception as exc:  # 网络错误 / JSON 解析失败
        raise StorageError(source, url, None, str(exc)) from exc


def probe(source, url, timeout=10.0):
    """轻量健康探测：请求成功即 ready，任何失败即 unavailable。

    返回 openapi SourceStatus 兼容的 dict，附 detail 与耗时便于排障。
    """
    started = time.monotonic()
    try:
        http_json(source, "GET", url, timeout=timeout)
        status, detail = "ready", ""
    except StorageError as exc:
        status, detail = "unavailable", exc.detail or str(exc)
    return {
        "status": status,
        "detail": detail[:200],
        "latencyMs": int((time.monotonic() - started) * 1000),
    }
