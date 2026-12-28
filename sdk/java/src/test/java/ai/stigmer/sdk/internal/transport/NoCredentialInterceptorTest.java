package ai.stigmer.sdk.internal.transport;

import ai.stigmer.agentic.session.v1.StreamSessionEventsRequest;
import ai.stigmer.agentic.skill.v1.GetArtifactRequest;
import ai.stigmer.agentic.skill.v1.SkillQueryControllerGrpc;
import ai.stigmer.sdk.StigmerClient;
import ai.stigmer.sdk.gen.StigmerException;
import io.grpc.HandlerRegistry;
import io.grpc.ManagedChannel;
import io.grpc.Metadata;
import io.grpc.MethodDescriptor;
import io.grpc.Server;
import io.grpc.ServerCall;
import io.grpc.ServerMethodDefinition;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.netty.shaded.io.grpc.netty.NettyServerBuilder;
import io.grpc.stub.MetadataUtils;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.function.Executable;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.util.List;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** A client without a credential is told how to pass one when a server refuses it. */
@DisplayName("NoCredentialInterceptor")
class NoCredentialInterceptorTest {

    private static final String REFUSAL = "authentication token missing";
    private static final String HINTED = "authentication token missing. This client has no credential:"
            + " use StigmerClient.builder(apiKey) with an API key (keys start stk_, for example"
            + " System.getenv(\"STIGMER_API_KEY\")), or builder().tokenProvider(...).";

    private static final Metadata.Key<String> AUTHORIZATION =
            Metadata.Key.of("authorization", Metadata.ASCII_STRING_MARSHALLER);
    private static final Metadata.Key<String> TRAILER =
            Metadata.Key.of("x-request-id", Metadata.ASCII_STRING_MARSHALLER);

    private volatile Status refusal = Status.UNAUTHENTICATED.withDescription(REFUSAL);
    private Server server;

    /** Refuses every method, whatever its name, with {@link #refusal}. */
    private final HandlerRegistry refuseEverything = new HandlerRegistry() {
        @Override
        public ServerMethodDefinition<?, ?> lookupMethod(String methodName, String authority) {
            MethodDescriptor<InputStream, InputStream> method =
                    MethodDescriptor.<InputStream, InputStream>newBuilder()
                            .setType(MethodDescriptor.MethodType.UNKNOWN)
                            .setFullMethodName(methodName)
                            .setRequestMarshaller(RAW)
                            .setResponseMarshaller(RAW)
                            .build();
            return ServerMethodDefinition.create(method, (call, headers) -> {
                Metadata trailers = new Metadata();
                trailers.put(TRAILER, "req-1");
                call.close(refusal, trailers);
                return new ServerCall.Listener<>() {};
            });
        }
    };

    private static final MethodDescriptor.Marshaller<InputStream> RAW = new MethodDescriptor.Marshaller<>() {
        @Override
        public InputStream stream(InputStream value) {
            return value;
        }

        @Override
        public InputStream parse(InputStream stream) {
            return new ByteArrayInputStream(new byte[0]);
        }
    };

    @BeforeEach
    void startServer() throws Exception {
        server = NettyServerBuilder.forPort(0).fallbackHandlerRegistry(refuseEverything).build().start();
    }

    @AfterEach
    void stopServer() throws Exception {
        server.shutdownNow();
        server.awaitTermination(5, TimeUnit.SECONDS);
    }

    /** What a single call and a stream each throw. */
    private List<StigmerException> refusals(StigmerClient.Builder builder) throws Exception {
        try (StigmerClient client = builder.baseUrl("localhost:" + server.getPort()).insecure().build()) {
            Executable single = () -> client.session.get("ses_1");
            Executable stream = () -> client.session
                    .streamEvents(StreamSessionEventsRequest.getDefaultInstance()).hasNext();
            return List.of(
                    assertThrows(StigmerException.class, single),
                    assertThrows(StigmerException.class, stream));
        }
    }

    @Test
    @DisplayName("with no credential, a single call and a stream both carry the hint")
    void hintsWithNoCredential() throws Exception {
        for (StigmerException e : refusals(StigmerClient.builder())) {
            assertEquals(HINTED, e.getMessage());
            assertTrue(e.isUnauthenticated());
        }
    }

    @Test
    @DisplayName("a refusal with no message becomes the hint alone")
    void hintAloneWhenTheServerSaysNothing() throws Exception {
        refusal = Status.UNAUTHENTICATED;
        for (StigmerException e : refusals(StigmerClient.builder())) {
            assertEquals(NoCredentialInterceptor.HINT, e.getMessage());
        }
    }

    @Test
    @DisplayName("with a key or a token provider the server's message is unchanged")
    void unchangedWithACredential() throws Exception {
        for (StigmerException e : refusals(StigmerClient.builder("stk_test_key"))) {
            assertEquals(REFUSAL, e.getMessage());
        }
        for (StigmerException e : refusals(StigmerClient.builder().tokenProvider(() -> "token"))) {
            assertEquals(REFUSAL, e.getMessage());
        }
    }

    @Test
    @DisplayName("any other error code is unchanged")
    void unchangedForOtherCodes() throws Exception {
        refusal = Status.PERMISSION_DENIED.withDescription("not yours");
        for (StigmerException e : refusals(StigmerClient.builder())) {
            assertEquals("not yours", e.getMessage());
            assertFalse(e.isUnauthenticated());
        }
    }

    @Test
    @DisplayName("the trailing metadata is kept, and a call's own authorization header means no hint")
    void keepsTrailersAndRespectsTheCallsOwnHeader() throws Exception {
        ManagedChannel channel = StigmerChannel.create(new StigmerChannel.Config(
                "localhost:" + server.getPort(), null, true));
        try {
            SkillQueryControllerGrpc.SkillQueryControllerBlockingStub stub =
                    SkillQueryControllerGrpc.newBlockingStub(channel);

            StatusRuntimeException refused = assertThrows(StatusRuntimeException.class,
                    () -> stub.getArtifact(GetArtifactRequest.getDefaultInstance()));
            assertEquals(HINTED, refused.getStatus().getDescription());
            assertEquals("req-1", refused.getTrailers().get(TRAILER));

            Metadata own = new Metadata();
            own.put(AUTHORIZATION, "Bearer expired");
            StatusRuntimeException withHeader = assertThrows(StatusRuntimeException.class,
                    () -> stub.withInterceptors(MetadataUtils.newAttachHeadersInterceptor(own))
                            .getArtifact(GetArtifactRequest.getDefaultInstance()));
            assertEquals(REFUSAL, withHeader.getStatus().getDescription());
        } finally {
            channel.shutdownNow();
            channel.awaitTermination(5, TimeUnit.SECONDS);
        }
    }
}
