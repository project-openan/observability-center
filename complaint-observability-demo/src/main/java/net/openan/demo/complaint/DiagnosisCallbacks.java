/*
 * Copyright (c) 2026 Huawei Technologies Co., Ltd.
 * All Rights Reserved.
 *
 * SPDX-License-Identifier: Apache-2.0
 *
 *    Licensed under the Apache License, Version 2.0 (the License); you may
 *    not use this file except in compliance with the License. You may obtain
 *    a copy of the License at
 *
 *         http://www.apache.org/licenses/LICENSE-2.0
 *
 *    Unless required by applicable law or agreed to in writing, software
 *    distributed under the License is distributed on an AS IS BASIS, WITHOUT
 *    WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. See the
 *    License for the specific language governing permissions and limitations
 *    under the License.
 */
package net.openan.demo.complaint;

import java.time.Duration;
import java.util.Objects;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import io.opentelemetry.context.Context;

/** Correlates a preconfigured webhook's response with the waiting diagnosis task. */
final class DiagnosisCallbacks {
    private static final ObjectMapper JSON = new ObjectMapper();
    record Result(String runId, String taskId, boolean success, String summary, String a2aTaskId, String a2aContextId) {
        Result(String runId, String taskId, boolean success) { this(runId, taskId, success, "", taskId, runId); }
        Result(String runId, String taskId, boolean success, String summary) { this(runId, taskId, success, summary, taskId, runId); }
    }
    private record Key(String runId, String taskId) { }
    private record Pending(CompletableFuture<Result> future, Context context) { }
    private final ConcurrentHashMap<Key, Pending> pending = new ConcurrentHashMap<>();

    CompletableFuture<Result> expect(String runId, String taskId, Duration timeout) {
        Key key = key(runId, taskId);
        if (timeout == null || timeout.isZero() || timeout.isNegative()) {
            throw new IllegalArgumentException("timeout must be positive");
        }
        CompletableFuture<Result> future = new CompletableFuture<>();
        Pending registration = new Pending(future, Context.current());
        if (pending.putIfAbsent(key, registration) != null) {
            throw new IllegalStateException("diagnosis callback is already registered");
        }
        future.orTimeout(timeout.toMillis(), TimeUnit.MILLISECONDS)
                .whenComplete((result, failure) -> pending.remove(key, registration));
        return future;
    }

    boolean receive(Result result) {
        Objects.requireNonNull(result, "result");
        Pending registration = pending.get(key(result.runId(), result.taskId()));
        if (registration == null) return false;
        try (var scope = registration.context().makeCurrent()) {
            return registration.future().complete(result);
        }
    }

    /** Consumes a v1 A2A StreamResponse statusUpdate, never task text or artifacts. */
    boolean receiveWebhook(String body) throws IOException {
        JsonNode root = JSON.readTree(body);
        JsonNode event = root == null ? null : root.get("statusUpdate");
        if (event == null || !event.isObject()) throw new IllegalArgumentException("statusUpdate required");
        String a2aTaskId = event.path("taskId").asText("");
        String a2aContextId = event.path("contextId").asText("");
        String runId = event.path("metadata").path("demo.run_id").asText(a2aContextId);
        String taskId = event.path("metadata").path("demo.psop_task_id").asText(a2aTaskId);
        String state = event.path("status").path("state").asText("");
        if (!state.equals("TASK_STATE_COMPLETED") && !state.equals("TASK_STATE_FAILED")) {
            throw new IllegalArgumentException("terminal task state required");
        }
        String summary = event.path("metadata").path("demo.diagnosis_summary").asText("");
        if (a2aTaskId.isBlank() || a2aContextId.isBlank()) throw new IllegalArgumentException("A2A task and context IDs required");
        return receive(new Result(runId, taskId, state.equals("TASK_STATE_COMPLETED"), summary, a2aTaskId, a2aContextId));
    }

    private static Key key(String runId, String taskId) {
        if (runId == null || runId.isBlank() || taskId == null || taskId.isBlank()) {
            throw new IllegalArgumentException("runId and taskId are required");
        }
        return new Key(runId, taskId);
    }
}
