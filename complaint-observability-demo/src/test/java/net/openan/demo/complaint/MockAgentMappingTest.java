/*
 * Copyright (c) 2026 Huawei Technologies Co., Ltd.
 * All Rights Reserved.
 *
 * SPDX-License-Identifier: Apache-2.0
 *
 *    Licensed under the Apache License, Version 2.0 (the "License"); you may
 *    not use this file except in compliance with the License. You may obtain
 *    a copy of the License at
 *
 *         http://www.apache.org/licenses/LICENSE-2.0
 *
 *    Unless required by applicable law or agreed to in writing, software
 *    distributed under the License is distributed on an "AS IS" BASIS, WITHOUT
 *    WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. See the
 *    License for the specific language governing permissions and limitations
 *    under the License.
 */

package net.openan.demo.complaint;

import dev.openan.workflow.engine.model.SendMessageResult;
import static org.junit.jupiter.api.Assertions.assertFalse;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.a2aproject.sdk.transport.rest.handler.RestHandler;

class MockAgentMappingTest {
    @Test
    void webhookCompletionRestoresRegisteredTaskContextAndWorkerContext() throws Exception {
        var callbacks = new DiagnosisCallbacks();
        var parent = io.opentelemetry.api.trace.Span.wrap(io.opentelemetry.api.trace.SpanContext.create(
            "0123456789abcdef0123456789abcdef", "0123456789abcdef",
            io.opentelemetry.api.trace.TraceFlags.getSampled(), io.opentelemetry.api.trace.TraceState.getDefault()));
        java.util.concurrent.CompletableFuture<DiagnosisCallbacks.Result> pending;
        var observed = new java.util.concurrent.atomic.AtomicReference<String>();
        try (var scope = io.opentelemetry.context.Context.root().with(parent).makeCurrent()) {
            pending = callbacks.expect("run-a", "task-a", java.time.Duration.ofSeconds(5));
            pending.thenAccept(result -> observed.set(io.opentelemetry.api.trace.Span.current().getSpanContext().getTraceId()));
        }
        var worker = java.util.concurrent.Executors.newSingleThreadExecutor();
        try {
            assertFalse(callbacks.receive(new DiagnosisCallbacks.Result("run-a", "task-b", true)));
            assertFalse(pending.isDone());
            assertTrue(worker.submit(() -> callbacks.receive(new DiagnosisCallbacks.Result("run-a", "task-a", true))).get());
            assertEquals(parent.getSpanContext().getTraceId(), observed.get());
            assertFalse(worker.submit(() -> io.opentelemetry.api.trace.Span.current().getSpanContext().isValid()).get());
            assertFalse(callbacks.receive(new DiagnosisCallbacks.Result("run-a", "task-a", true)));
        } finally { worker.shutdownNow(); }
    }
    @Test
    void unknownTaskNeverFallsBackToAnotherTasksTrace() {
        var config = net.openan.observability.SdkConfig.builder().serviceName("task-isolation-test").enabled(false).build();
        try (var sdk = net.openan.observability.ObservabilitySdk.start(config);
             var fallback = sdk.observe().trace("SendMessage", net.openan.observability.SignalKind.CLIENT, Map.of());
             var parent = sdk.observe().trace("SendMessage", net.openan.observability.SignalKind.CLIENT, Map.of())) {
            var parents = new TraceParentRegistry(fallback);
            parents.register("task-a", parent);
            org.junit.jupiter.api.Assertions.assertSame(parent, parents.find("task-a"));
            org.junit.jupiter.api.Assertions.assertNull(parents.find("task-b"));
            org.junit.jupiter.api.Assertions.assertSame(fallback, parents.find(null));
        }
    }
    @Test
    void interruptedStreamDoesNotReportSuccess() throws Exception {
        var config = net.openan.observability.SdkConfig.builder().serviceName("broken-stream-test").enabled(false).build();
        try (var sdk = net.openan.observability.ObservabilitySdk.start(config);
             var socket = new java.net.ServerSocket(0, 1, java.net.InetAddress.getByName("127.0.0.1"))) {
            var producer = java.util.concurrent.CompletableFuture.runAsync(() -> {
                try (var client = socket.accept()) {
                    var input = client.getInputStream();
                    int previous = 0, current, endings = 0;
                    while ((current = input.read()) != -1) {
                        if (previous == '\r' && current == '\n') endings++; else if (current != '\r') endings = 0;
                        previous = current;
                        if (endings == 2) break;
                    }
                    client.getOutputStream().write(("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n"
                            + "Connection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                    client.getOutputStream().flush();
                } catch (Exception error) { throw new java.util.concurrent.CompletionException(error); }
            });
            String url = "http://127.0.0.1:" + socket.getLocalPort();
            var card = HttpMockAgentServer.agentCard("Transport Complaint Agent", url);
            var message = org.a2aproject.sdk.spec.Message.builder().messageId(java.util.UUID.randomUUID().toString())
                    .role(org.a2aproject.sdk.spec.Message.Role.ROLE_USER)
                    .parts(new org.a2aproject.sdk.spec.TextPart("test"))
                    .metadata(Map.of("demo.skill", "Leased-Line Complaint Restoration", "demo.extension.name", "notification-t"))
                    .build();
            var params = org.a2aproject.sdk.spec.MessageSendParams.builder().message(message).build();
            var runtime = new SocketA2AJavaClientRuntime(3, sdk.observe());
            assertThrows(IllegalStateException.class, () -> runtime.sendMessage(card, params, null, null, null));
            producer.get(5, java.util.concurrent.TimeUnit.SECONDS);
        }
    }
    @Test
    void streamsActualA2aEventsOverHttp() throws Exception {
        System.setProperty("demo.streaming.enabled", "true");
        var config = net.openan.observability.SdkConfig.builder().serviceName("stream-test").enabled(false).build();
        try (var sdk = net.openan.observability.ObservabilitySdk.start(config)) {
            var codec = new TaskTCodec(java.nio.file.Path.of("src/main/resources/a2at/demo.env"));
            var router = new MockAgentRouter("success", sdk.observe(), codec);
            try (var server = HttpMockAgentServer.start("WAIMO Complaint Agent", router)) {
                var message = org.a2aproject.sdk.spec.Message.builder()
                        .messageId(java.util.UUID.randomUUID().toString())
                        .role(org.a2aproject.sdk.spec.Message.Role.ROLE_USER)
                        .parts(new org.a2aproject.sdk.spec.TextPart("test"))
                        .metadata(Map.of("demo.skill", "Leased-Line Complaint Restoration", "demo.extension.name", "notification-t"))
                        .build();
                var params = org.a2aproject.sdk.spec.MessageSendParams.builder().message(message).build();
                var runtime = new SocketA2AJavaClientRuntime(10, sdk.observe());
                var events = runtime.sendMessage(server.agentCard(), params, null, null, null);
                assertTrue(events.iterator().hasNext());
            }
        } finally {
            System.clearProperty("demo.streaming.enabled");
        }
    }
    @Test
    void pushSenderDeliversWebhookAndRejectsAnUnknownTask() throws Exception {
        DiagnosisCallbacks callbacks = new DiagnosisCallbacks();
        var future = callbacks.expect("run-push", "task-push", java.time.Duration.ofSeconds(5));
        var config = net.openan.observability.SdkConfig.builder().serviceName("webhook-test").enabled(false).build();
        try (var sdk = net.openan.observability.ObservabilitySdk.start(config);
             var server = HttpMockAgentServer.start("WAIMO Complaint Agent", null, 0, null, null, callbacks)) {
            var sender = new DiagnosisWebhookSender(java.net.URI.create(server.url() + "/callbacks/diagnosis"), sdk.observe(),
                    "Transport Complaint Agent", "0.1.0", "SendMessage");
            sender.send(new DiagnosisCallbacks.Result("run-push", "task-push", true,
                    "诊断完成", "remote-a2a-task", "remote-a2a-context"));
            var received = future.get(2, java.util.concurrent.TimeUnit.SECONDS);
            assertTrue(received.success());
            assertEquals("remote-a2a-task", received.a2aTaskId());
            assertEquals("remote-a2a-context", received.a2aContextId());
            assertEquals("诊断完成", received.summary());
            assertThrows(java.io.IOException.class,
                    () -> sender.send(new DiagnosisCallbacks.Result("run-push", "unknown", true)));
        }
    }
    @Test
    void webhookReceivesAnActualHttpStatusUpdate() throws Exception {
        DiagnosisCallbacks callbacks = new DiagnosisCallbacks();
        var future = callbacks.expect("run-http", "task-http", java.time.Duration.ofSeconds(5));
        try (HttpMockAgentServer server = HttpMockAgentServer.start(
                "WAIMO Complaint Agent", null, 0, null, null, callbacks)) {
            var connection = (java.net.HttpURLConnection) new java.net.URL(
                    server.url() + "/callbacks/diagnosis").openConnection(java.net.Proxy.NO_PROXY);
            connection.setConnectTimeout(2000);
            connection.setReadTimeout(2000);
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            String body = "{\"statusUpdate\":{\"contextId\":\"run-http\",\"taskId\":\"task-http\","
                    + "\"status\":{\"state\":\"TASK_STATE_COMPLETED\"}}}";
            try (var output = connection.getOutputStream()) {
                output.write(body.getBytes(StandardCharsets.UTF_8));
            }
            assertEquals(202, connection.getResponseCode());
            assertTrue(future.get(2, java.util.concurrent.TimeUnit.SECONDS).success());
            connection.disconnect();
        }
    }
    @Test
    void webhookAcceptsOnlyMatchingTerminalStatusUpdates() throws Exception {
        DiagnosisCallbacks callbacks = new DiagnosisCallbacks();
        var future = callbacks.expect("run-1", "task-1", java.time.Duration.ofSeconds(2));
        String body = "{\"statusUpdate\":{\"contextId\":\"run-1\",\"taskId\":\"task-1\","
                + "\"status\":{\"state\":\"TASK_STATE_FAILED\"}}}";
        assertTrue(callbacks.receiveWebhook(body));
        assertFalse(future.get(2, java.util.concurrent.TimeUnit.SECONDS).success());
        assertFalse(callbacks.receiveWebhook(body));
        assertThrows(IllegalArgumentException.class,
                () -> callbacks.receiveWebhook("{\"statusUpdate\":{\"status\":{\"state\":\"TASK_STATE_WORKING\"}}}"));
    }
    @Test
    void diagnosisCallbackRequiresMatchingTaskAndIsAcceptedOnce() throws Exception {
        DiagnosisCallbacks callbacks = new DiagnosisCallbacks();
        var future = callbacks.expect("run-1", "task-1", java.time.Duration.ofSeconds(2));
        assertFalse(callbacks.receive(new DiagnosisCallbacks.Result("run-1", "task-2", true)));
        var result = new DiagnosisCallbacks.Result("run-1", "task-1", true);
        assertTrue(callbacks.receive(result));
        assertEquals(result, future.get(2, java.util.concurrent.TimeUnit.SECONDS));
        assertFalse(callbacks.receive(result));
    }

    @Test
    void diagnosisCallbackExpiresAndRejectsLateResults() {
        DiagnosisCallbacks callbacks = new DiagnosisCallbacks();
        var future = callbacks.expect("run-1", "task-1", java.time.Duration.ofMillis(20));
        assertThrows(java.util.concurrent.ExecutionException.class,
                () -> future.get(2, java.util.concurrent.TimeUnit.SECONDS));
        assertFalse(callbacks.receive(new DiagnosisCallbacks.Result("run-1", "task-1", true)));
    }
    @Test
    void writesEachStreamingResponseAsAnSseEvent() throws Exception {
        var publisher = new java.util.concurrent.SubmissionPublisher<String>();
        var response = new RestHandler.HTTPRestStreamingResponse(publisher);
        var output = new ByteArrayOutputStream();
        var writer = java.util.concurrent.CompletableFuture.runAsync(() -> {
            try {
                HttpMockAgentServer.writeStreamingResponse(output, response);
            } catch (Exception error) {
                throw new java.util.concurrent.CompletionException(error);
            }
        });
        long deadline = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(5);
        while (!publisher.hasSubscribers() && System.nanoTime() < deadline) Thread.yield();
        assertTrue(publisher.hasSubscribers());
        publisher.submit("{\"stage\":\"plan\"}");
        publisher.submit("{\"stage\":\"result\"}");
        publisher.close();
        writer.get(5, java.util.concurrent.TimeUnit.SECONDS);
        String wire = output.toString(StandardCharsets.UTF_8);
        assertTrue(wire.contains("Content-Type: text/event-stream"));
        assertTrue(wire.contains("data: {\"stage\":\"plan\"}\n\n"));
        assertTrue(wire.contains("data: {\"stage\":\"result\"}\n\n"));
    }
    @Test
    void responseSummaryContainsStateButExcludesFailureMessage() {
        SendMessageResult result = SendMessageResult.builder()
                .taskState("TASK_STATE_FAILED")
                .failureCode("diagnosis.unavailable")
                .failureMessage("customer-sensitive-content")
                .build();
        String summary = A2AObservationAttributes.response(result);
        assertTrue(summary.contains("TASK_STATE_FAILED"));
        assertTrue(summary.contains("failure"));
        assertFalse(summary.contains("customer-sensitive-content"));
    }

    @Test
    void taskTAttributesUseTheBusinessObjectInsteadOfThePsopStepName() {
        Map<String, Object> metadata = new java.util.LinkedHashMap<>();
        metadata.put("demo.skill", "Leased-Line Complaint Diagnosis");
        metadata.put("demo.step", "投诉诊断处置");
        ComplaintTaskSemantics.apply(metadata, "Transport Complaint Agent", "Leased-Line Complaint Diagnosis");

        Map<String, Object> attributes = new java.util.LinkedHashMap<>();
        A2AObservationAttributes.addTaskT(attributes, metadata);

        assertEquals("集客专线业务投诉诊断", attributes.get("task.type"));
        assertEquals(ComplaintTaskSemantics.CIRCUIT, attributes.get("task.object"));
    }

    @Test
    void restorationTaskUsesTheRestorationBusinessSemantics() {
        Map<String, Object> metadata = new java.util.LinkedHashMap<>();
        metadata.put("demo.step", "投诉诊断处置");
        ComplaintTaskSemantics.applyRestoration(metadata);

        Map<String, Object> attributes = new java.util.LinkedHashMap<>();
        A2AObservationAttributes.addTaskT(attributes, metadata);

        assertEquals("集客专线业务投诉抢通", attributes.get("task.type"));
        assertEquals(ComplaintTaskSemantics.CIRCUIT, attributes.get("task.object"));
    }
    @Test
    void keepsThePr29NamesMappedToMockagentCards() throws Exception {
        ObjectMapper mapper = new ObjectMapper();
        try (InputStream input = getClass().getResourceAsStream("/mockagent/agent-mapping.json")) {
            Map<String, Object> document = mapper.readValue(input, new TypeReference<>() {
            });
            List<Map<String, Object>> mappings = (List<Map<String, Object>>) document.get("mapping");

            assertEquals(4, mappings.size());
            assertTrue(mappings.stream().anyMatch(mapping ->
                    "WAIMO Complaint Agent".equals(mapping.get("workflowAgent"))
                            && "mockagent_an-l4-complaint-handling-agent".equals(mapping.get("mockagentCard"))));
            assertTrue(mappings.stream().anyMatch(mapping ->
                    "Transport Complaint Agent".equals(mapping.get("workflowAgent"))
                            && "mockagent_an-l4-transport-network-fault-management-agent"
                            .equals(mapping.get("mockagentCard"))));
        }
    }
}
