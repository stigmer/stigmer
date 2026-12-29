package ai.stigmer.sdk.internal.transport;

import io.grpc.CallOptions;
import io.grpc.Channel;
import io.grpc.ClientCall;
import io.grpc.ClientInterceptor;
import io.grpc.ForwardingClientCall.SimpleForwardingClientCall;
import io.grpc.ForwardingClientCallListener.SimpleForwardingClientCallListener;
import io.grpc.Metadata;
import io.grpc.MethodDescriptor;
import io.grpc.Status;

/**
 * gRPC interceptor that says how to pass a credential when a client without
 * one is refused as unauthenticated, unary and streaming alike.
 *
 * <p>The hint goes into the status's description, which the
 * {@code StigmerException} takes its message from; the code and the trailing
 * metadata stay as the server sent them. A call that carries its own
 * {@code authorization} header is left alone: it has a credential, so the hint
 * would point away from the real cause.
 */
final class NoCredentialInterceptor implements ClientInterceptor {

    static final String HINT = "This client has no credential: use StigmerClient.builder(apiKey) with an API key"
            + " (keys start stk_, for example System.getenv(\"STIGMER_API_KEY\")), or builder().tokenProvider(...).";

    @Override
    public <ReqT, RespT> ClientCall<ReqT, RespT> interceptCall(
            MethodDescriptor<ReqT, RespT> method,
            CallOptions callOptions,
            Channel next) {
        return new SimpleForwardingClientCall<>(next.newCall(method, callOptions)) {
            @Override
            public void start(Listener<RespT> responseListener, Metadata headers) {
                if (headers.containsKey(BearerInterceptor.AUTH_KEY)) {
                    super.start(responseListener, headers);
                    return;
                }
                super.start(new SimpleForwardingClientCallListener<>(responseListener) {
                    @Override
                    public void onClose(Status status, Metadata trailers) {
                        super.onClose(hinted(status), trailers);
                    }
                }, headers);
            }
        };
    }

    private static Status hinted(Status status) {
        if (status.getCode() != Status.Code.UNAUTHENTICATED) {
            return status;
        }
        String message = status.getDescription();
        return status.withDescription(
                message == null || message.isEmpty() ? HINT : message + ". " + HINT);
    }
}
