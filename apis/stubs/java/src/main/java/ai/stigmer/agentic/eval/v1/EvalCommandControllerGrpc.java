package ai.stigmer.agentic.eval.v1;

import static io.grpc.MethodDescriptor.generateFullMethodName;

/**
 * <pre>
 * EvalCommandController handles write operations for an agent's evals:
 * every agent keeps one set, made by its first push or case and deleted
 * with the agent.
 * </pre>
 */
@io.grpc.stub.annotations.GrpcGenerated
public final class EvalCommandControllerGrpc {

  private EvalCommandControllerGrpc() {}

  public static final java.lang.String SERVICE_NAME = "ai.stigmer.agentic.eval.v1.EvalCommandController";

  // Static method descriptors that strictly reflect the proto.
  private static volatile io.grpc.MethodDescriptor<ai.stigmer.agentic.eval.v1.PushEvalRequest,
      ai.stigmer.agentic.eval.v1.Eval> getPushMethod;

  @io.grpc.stub.annotations.RpcMethod(
      fullMethodName = SERVICE_NAME + '/' + "push",
      requestType = ai.stigmer.agentic.eval.v1.PushEvalRequest.class,
      responseType = ai.stigmer.agentic.eval.v1.Eval.class,
      methodType = io.grpc.MethodDescriptor.MethodType.UNARY)
  public static io.grpc.MethodDescriptor<ai.stigmer.agentic.eval.v1.PushEvalRequest,
      ai.stigmer.agentic.eval.v1.Eval> getPushMethod() {
    io.grpc.MethodDescriptor<ai.stigmer.agentic.eval.v1.PushEvalRequest, ai.stigmer.agentic.eval.v1.Eval> getPushMethod;
    if ((getPushMethod = EvalCommandControllerGrpc.getPushMethod) == null) {
      synchronized (EvalCommandControllerGrpc.class) {
        if ((getPushMethod = EvalCommandControllerGrpc.getPushMethod) == null) {
          EvalCommandControllerGrpc.getPushMethod = getPushMethod =
              io.grpc.MethodDescriptor.<ai.stigmer.agentic.eval.v1.PushEvalRequest, ai.stigmer.agentic.eval.v1.Eval>newBuilder()
              .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
              .setFullMethodName(generateFullMethodName(SERVICE_NAME, "push"))
              .setSampledToLocalTracing(true)
              .setRequestMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.eval.v1.PushEvalRequest.getDefaultInstance()))
              .setResponseMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.eval.v1.Eval.getDefaultInstance()))
              .setSchemaDescriptor(new EvalCommandControllerMethodDescriptorSupplier("push"))
              .build();
        }
      }
    }
    return getPushMethod;
  }

  private static volatile io.grpc.MethodDescriptor<ai.stigmer.agentic.eval.v1.AddEvalCaseFromRunRequest,
      ai.stigmer.agentic.eval.v1.Eval> getAddCaseFromRunMethod;

  @io.grpc.stub.annotations.RpcMethod(
      fullMethodName = SERVICE_NAME + '/' + "addCaseFromRun",
      requestType = ai.stigmer.agentic.eval.v1.AddEvalCaseFromRunRequest.class,
      responseType = ai.stigmer.agentic.eval.v1.Eval.class,
      methodType = io.grpc.MethodDescriptor.MethodType.UNARY)
  public static io.grpc.MethodDescriptor<ai.stigmer.agentic.eval.v1.AddEvalCaseFromRunRequest,
      ai.stigmer.agentic.eval.v1.Eval> getAddCaseFromRunMethod() {
    io.grpc.MethodDescriptor<ai.stigmer.agentic.eval.v1.AddEvalCaseFromRunRequest, ai.stigmer.agentic.eval.v1.Eval> getAddCaseFromRunMethod;
    if ((getAddCaseFromRunMethod = EvalCommandControllerGrpc.getAddCaseFromRunMethod) == null) {
      synchronized (EvalCommandControllerGrpc.class) {
        if ((getAddCaseFromRunMethod = EvalCommandControllerGrpc.getAddCaseFromRunMethod) == null) {
          EvalCommandControllerGrpc.getAddCaseFromRunMethod = getAddCaseFromRunMethod =
              io.grpc.MethodDescriptor.<ai.stigmer.agentic.eval.v1.AddEvalCaseFromRunRequest, ai.stigmer.agentic.eval.v1.Eval>newBuilder()
              .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
              .setFullMethodName(generateFullMethodName(SERVICE_NAME, "addCaseFromRun"))
              .setSampledToLocalTracing(true)
              .setRequestMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.eval.v1.AddEvalCaseFromRunRequest.getDefaultInstance()))
              .setResponseMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.eval.v1.Eval.getDefaultInstance()))
              .setSchemaDescriptor(new EvalCommandControllerMethodDescriptorSupplier("addCaseFromRun"))
              .build();
        }
      }
    }
    return getAddCaseFromRunMethod;
  }

  private static volatile io.grpc.MethodDescriptor<ai.stigmer.agentic.eval.v1.AddEvalCaseRequest,
      ai.stigmer.agentic.eval.v1.Eval> getAddCaseMethod;

  @io.grpc.stub.annotations.RpcMethod(
      fullMethodName = SERVICE_NAME + '/' + "addCase",
      requestType = ai.stigmer.agentic.eval.v1.AddEvalCaseRequest.class,
      responseType = ai.stigmer.agentic.eval.v1.Eval.class,
      methodType = io.grpc.MethodDescriptor.MethodType.UNARY)
  public static io.grpc.MethodDescriptor<ai.stigmer.agentic.eval.v1.AddEvalCaseRequest,
      ai.stigmer.agentic.eval.v1.Eval> getAddCaseMethod() {
    io.grpc.MethodDescriptor<ai.stigmer.agentic.eval.v1.AddEvalCaseRequest, ai.stigmer.agentic.eval.v1.Eval> getAddCaseMethod;
    if ((getAddCaseMethod = EvalCommandControllerGrpc.getAddCaseMethod) == null) {
      synchronized (EvalCommandControllerGrpc.class) {
        if ((getAddCaseMethod = EvalCommandControllerGrpc.getAddCaseMethod) == null) {
          EvalCommandControllerGrpc.getAddCaseMethod = getAddCaseMethod =
              io.grpc.MethodDescriptor.<ai.stigmer.agentic.eval.v1.AddEvalCaseRequest, ai.stigmer.agentic.eval.v1.Eval>newBuilder()
              .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
              .setFullMethodName(generateFullMethodName(SERVICE_NAME, "addCase"))
              .setSampledToLocalTracing(true)
              .setRequestMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.eval.v1.AddEvalCaseRequest.getDefaultInstance()))
              .setResponseMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.eval.v1.Eval.getDefaultInstance()))
              .setSchemaDescriptor(new EvalCommandControllerMethodDescriptorSupplier("addCase"))
              .build();
        }
      }
    }
    return getAddCaseMethod;
  }

  private static volatile io.grpc.MethodDescriptor<ai.stigmer.agentic.eval.v1.RemoveEvalCaseRequest,
      ai.stigmer.agentic.eval.v1.Eval> getRemoveCaseMethod;

  @io.grpc.stub.annotations.RpcMethod(
      fullMethodName = SERVICE_NAME + '/' + "removeCase",
      requestType = ai.stigmer.agentic.eval.v1.RemoveEvalCaseRequest.class,
      responseType = ai.stigmer.agentic.eval.v1.Eval.class,
      methodType = io.grpc.MethodDescriptor.MethodType.UNARY)
  public static io.grpc.MethodDescriptor<ai.stigmer.agentic.eval.v1.RemoveEvalCaseRequest,
      ai.stigmer.agentic.eval.v1.Eval> getRemoveCaseMethod() {
    io.grpc.MethodDescriptor<ai.stigmer.agentic.eval.v1.RemoveEvalCaseRequest, ai.stigmer.agentic.eval.v1.Eval> getRemoveCaseMethod;
    if ((getRemoveCaseMethod = EvalCommandControllerGrpc.getRemoveCaseMethod) == null) {
      synchronized (EvalCommandControllerGrpc.class) {
        if ((getRemoveCaseMethod = EvalCommandControllerGrpc.getRemoveCaseMethod) == null) {
          EvalCommandControllerGrpc.getRemoveCaseMethod = getRemoveCaseMethod =
              io.grpc.MethodDescriptor.<ai.stigmer.agentic.eval.v1.RemoveEvalCaseRequest, ai.stigmer.agentic.eval.v1.Eval>newBuilder()
              .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
              .setFullMethodName(generateFullMethodName(SERVICE_NAME, "removeCase"))
              .setSampledToLocalTracing(true)
              .setRequestMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.eval.v1.RemoveEvalCaseRequest.getDefaultInstance()))
              .setResponseMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.eval.v1.Eval.getDefaultInstance()))
              .setSchemaDescriptor(new EvalCommandControllerMethodDescriptorSupplier("removeCase"))
              .build();
        }
      }
    }
    return getRemoveCaseMethod;
  }

  private static volatile io.grpc.MethodDescriptor<ai.stigmer.agentic.eval.v1.CreateEvalArtifactUploadUrlRequest,
      ai.stigmer.agentic.eval.v1.EvalArtifactUploadUrl> getCreateArtifactUploadUrlMethod;

  @io.grpc.stub.annotations.RpcMethod(
      fullMethodName = SERVICE_NAME + '/' + "createArtifactUploadUrl",
      requestType = ai.stigmer.agentic.eval.v1.CreateEvalArtifactUploadUrlRequest.class,
      responseType = ai.stigmer.agentic.eval.v1.EvalArtifactUploadUrl.class,
      methodType = io.grpc.MethodDescriptor.MethodType.UNARY)
  public static io.grpc.MethodDescriptor<ai.stigmer.agentic.eval.v1.CreateEvalArtifactUploadUrlRequest,
      ai.stigmer.agentic.eval.v1.EvalArtifactUploadUrl> getCreateArtifactUploadUrlMethod() {
    io.grpc.MethodDescriptor<ai.stigmer.agentic.eval.v1.CreateEvalArtifactUploadUrlRequest, ai.stigmer.agentic.eval.v1.EvalArtifactUploadUrl> getCreateArtifactUploadUrlMethod;
    if ((getCreateArtifactUploadUrlMethod = EvalCommandControllerGrpc.getCreateArtifactUploadUrlMethod) == null) {
      synchronized (EvalCommandControllerGrpc.class) {
        if ((getCreateArtifactUploadUrlMethod = EvalCommandControllerGrpc.getCreateArtifactUploadUrlMethod) == null) {
          EvalCommandControllerGrpc.getCreateArtifactUploadUrlMethod = getCreateArtifactUploadUrlMethod =
              io.grpc.MethodDescriptor.<ai.stigmer.agentic.eval.v1.CreateEvalArtifactUploadUrlRequest, ai.stigmer.agentic.eval.v1.EvalArtifactUploadUrl>newBuilder()
              .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
              .setFullMethodName(generateFullMethodName(SERVICE_NAME, "createArtifactUploadUrl"))
              .setSampledToLocalTracing(true)
              .setRequestMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.eval.v1.CreateEvalArtifactUploadUrlRequest.getDefaultInstance()))
              .setResponseMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.eval.v1.EvalArtifactUploadUrl.getDefaultInstance()))
              .setSchemaDescriptor(new EvalCommandControllerMethodDescriptorSupplier("createArtifactUploadUrl"))
              .build();
        }
      }
    }
    return getCreateArtifactUploadUrlMethod;
  }

  /**
   * Creates a new async stub that supports all call types for the service
   */
  public static EvalCommandControllerStub newStub(io.grpc.Channel channel) {
    io.grpc.stub.AbstractStub.StubFactory<EvalCommandControllerStub> factory =
      new io.grpc.stub.AbstractStub.StubFactory<EvalCommandControllerStub>() {
        @java.lang.Override
        public EvalCommandControllerStub newStub(io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
          return new EvalCommandControllerStub(channel, callOptions);
        }
      };
    return EvalCommandControllerStub.newStub(factory, channel);
  }

  /**
   * Creates a new blocking-style stub that supports all types of calls on the service
   */
  public static EvalCommandControllerBlockingV2Stub newBlockingV2Stub(
      io.grpc.Channel channel) {
    io.grpc.stub.AbstractStub.StubFactory<EvalCommandControllerBlockingV2Stub> factory =
      new io.grpc.stub.AbstractStub.StubFactory<EvalCommandControllerBlockingV2Stub>() {
        @java.lang.Override
        public EvalCommandControllerBlockingV2Stub newStub(io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
          return new EvalCommandControllerBlockingV2Stub(channel, callOptions);
        }
      };
    return EvalCommandControllerBlockingV2Stub.newStub(factory, channel);
  }

  /**
   * Creates a new blocking-style stub that supports unary and streaming output calls on the service
   */
  public static EvalCommandControllerBlockingStub newBlockingStub(
      io.grpc.Channel channel) {
    io.grpc.stub.AbstractStub.StubFactory<EvalCommandControllerBlockingStub> factory =
      new io.grpc.stub.AbstractStub.StubFactory<EvalCommandControllerBlockingStub>() {
        @java.lang.Override
        public EvalCommandControllerBlockingStub newStub(io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
          return new EvalCommandControllerBlockingStub(channel, callOptions);
        }
      };
    return EvalCommandControllerBlockingStub.newStub(factory, channel);
  }

  /**
   * Creates a new ListenableFuture-style stub that supports unary calls on the service
   */
  public static EvalCommandControllerFutureStub newFutureStub(
      io.grpc.Channel channel) {
    io.grpc.stub.AbstractStub.StubFactory<EvalCommandControllerFutureStub> factory =
      new io.grpc.stub.AbstractStub.StubFactory<EvalCommandControllerFutureStub>() {
        @java.lang.Override
        public EvalCommandControllerFutureStub newStub(io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
          return new EvalCommandControllerFutureStub(channel, callOptions);
        }
      };
    return EvalCommandControllerFutureStub.newStub(factory, channel);
  }

  /**
   * <pre>
   * EvalCommandController handles write operations for an agent's evals:
   * every agent keeps one set, made by its first push or case and deleted
   * with the agent.
   * </pre>
   */
  public interface AsyncService {

    /**
     * <pre>
     * Push an evals/ folder as an agent's evals, replacing every case they
     * held: a new version. Makes the agent's evals when it has none; pushing
     * the folder they already hold changes nothing, and with a new tag only
     * moves the tag. The response's status lists the cases and what could
     * not be read.
     * Error Cases:
     * - INVALID_ARGUMENT: the archive is not a ZIP within the limits, or no
     *   case in it loads; the error lists the problems
     * - NOT_FOUND: no such agent
     * - FAILED_PRECONDITION: replaces is not the current version, with the
     *   reason EVALS_CHANGED and metadata `current`, the current digest
     *   (empty when the agent has none); push again from it, or with force
     * - PERMISSION_DENIED: the caller may not edit the agent
     * </pre>
     */
    default void push(ai.stigmer.agentic.eval.v1.PushEvalRequest request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.eval.v1.Eval> responseObserver) {
      io.grpc.stub.ServerCalls.asyncUnimplementedUnaryCall(getPushMethod(), responseObserver);
    }

    /**
     * <pre>
     * Add a case built from a run (as buildCaseFromRun builds it) to the
     * evals of the agent the run's conversation ran, as a new version
     * holding the current version's files and the case. Makes the agent's
     * evals when this is their first case.
     * Error Cases:
     * - NOT_FOUND: no such run, or its agent is gone
     * - PERMISSION_DENIED: the caller may not view the run, or may not edit
     *   its agent
     * - FAILED_PRECONDITION: the run has not ended, its conversation ran no
     *   agent, or ran in another organization than the agent's
     * - ALREADY_EXISTS: the evals already hold a case of that name
     * </pre>
     */
    default void addCaseFromRun(ai.stigmer.agentic.eval.v1.AddEvalCaseFromRunRequest request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.eval.v1.Eval> responseObserver) {
      io.grpc.stub.ServerCalls.asyncUnimplementedUnaryCall(getAddCaseFromRunMethod(), responseObserver);
    }

    /**
     * <pre>
     * Add a case written from fields, as a person types one: what someone
     * asks, what a good answer does and, optionally, what it must not do. It
     * becomes `&lt;case&gt;/prompt.md` (the question, behind an empty frontmatter
     * block, so the case lists no tools and a try grants it none) and
     * `&lt;case&gt;/graders/criteria.md` (an `llm` rubric of the PASS line and the
     * FAIL line), added to the agent's evals as a new version holding the
     * current version's files and the case. Makes the agent's evals when this
     * is their first case.
     * Error Cases:
     * - INVALID_ARGUMENT: a field breaks its rules, or the case name is one
     *   the suite's root keeps for itself (`mocks`, `results`)
     * - NOT_FOUND: no such agent
     * - PERMISSION_DENIED: the caller may not edit the agent
     * - ALREADY_EXISTS: the evals already hold a case of that name
     * </pre>
     */
    default void addCase(ai.stigmer.agentic.eval.v1.AddEvalCaseRequest request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.eval.v1.Eval> responseObserver) {
      io.grpc.stub.ServerCalls.asyncUnimplementedUnaryCall(getAddCaseMethod(), responseObserver);
    }

    /**
     * <pre>
     * Remove one case from an agent's evals, as a new version holding every
     * other case and file. Removing the last case leaves a version with no
     * cases; the history is kept.
     * Error Cases:
     * - NOT_FOUND: no such agent, the agent has no evals (the reason
     *   AGENT_HAS_NO_EVALS, metadata `agent`, its id), or they hold no case
     *   of that name
     * - PERMISSION_DENIED: the caller may not edit the agent
     * </pre>
     */
    default void removeCase(ai.stigmer.agentic.eval.v1.RemoveEvalCaseRequest request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.eval.v1.Eval> responseObserver) {
      io.grpc.stub.ServerCalls.asyncUnimplementedUnaryCall(getRemoveCaseMethod(), responseObserver);
    }

    /**
     * <pre>
     * Mint a short-lived, single-use upload URL for staging an eval archive
     * that exceeds the gRPC message-size cap (10MB). Flow:
     * 1. createArtifactUploadUrl(agent, size_bytes) → { url, artifact_upload_ref }
     * 2. HTTP PUT the ZIP bytes to url
     * 3. push(PushEvalRequest{ agent, artifact_upload_ref })
     * </pre>
     */
    default void createArtifactUploadUrl(ai.stigmer.agentic.eval.v1.CreateEvalArtifactUploadUrlRequest request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.eval.v1.EvalArtifactUploadUrl> responseObserver) {
      io.grpc.stub.ServerCalls.asyncUnimplementedUnaryCall(getCreateArtifactUploadUrlMethod(), responseObserver);
    }
  }

  /**
   * Base class for the server implementation of the service EvalCommandController.
   * <pre>
   * EvalCommandController handles write operations for an agent's evals:
   * every agent keeps one set, made by its first push or case and deleted
   * with the agent.
   * </pre>
   */
  public static abstract class EvalCommandControllerImplBase
      implements io.grpc.BindableService, AsyncService {

    @java.lang.Override public final io.grpc.ServerServiceDefinition bindService() {
      return EvalCommandControllerGrpc.bindService(this);
    }
  }

  /**
   * A stub to allow clients to do asynchronous rpc calls to service EvalCommandController.
   * <pre>
   * EvalCommandController handles write operations for an agent's evals:
   * every agent keeps one set, made by its first push or case and deleted
   * with the agent.
   * </pre>
   */
  public static final class EvalCommandControllerStub
      extends io.grpc.stub.AbstractAsyncStub<EvalCommandControllerStub> {
    private EvalCommandControllerStub(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      super(channel, callOptions);
    }

    @java.lang.Override
    protected EvalCommandControllerStub build(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      return new EvalCommandControllerStub(channel, callOptions);
    }

    /**
     * <pre>
     * Push an evals/ folder as an agent's evals, replacing every case they
     * held: a new version. Makes the agent's evals when it has none; pushing
     * the folder they already hold changes nothing, and with a new tag only
     * moves the tag. The response's status lists the cases and what could
     * not be read.
     * Error Cases:
     * - INVALID_ARGUMENT: the archive is not a ZIP within the limits, or no
     *   case in it loads; the error lists the problems
     * - NOT_FOUND: no such agent
     * - FAILED_PRECONDITION: replaces is not the current version, with the
     *   reason EVALS_CHANGED and metadata `current`, the current digest
     *   (empty when the agent has none); push again from it, or with force
     * - PERMISSION_DENIED: the caller may not edit the agent
     * </pre>
     */
    public void push(ai.stigmer.agentic.eval.v1.PushEvalRequest request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.eval.v1.Eval> responseObserver) {
      io.grpc.stub.ClientCalls.asyncUnaryCall(
          getChannel().newCall(getPushMethod(), getCallOptions()), request, responseObserver);
    }

    /**
     * <pre>
     * Add a case built from a run (as buildCaseFromRun builds it) to the
     * evals of the agent the run's conversation ran, as a new version
     * holding the current version's files and the case. Makes the agent's
     * evals when this is their first case.
     * Error Cases:
     * - NOT_FOUND: no such run, or its agent is gone
     * - PERMISSION_DENIED: the caller may not view the run, or may not edit
     *   its agent
     * - FAILED_PRECONDITION: the run has not ended, its conversation ran no
     *   agent, or ran in another organization than the agent's
     * - ALREADY_EXISTS: the evals already hold a case of that name
     * </pre>
     */
    public void addCaseFromRun(ai.stigmer.agentic.eval.v1.AddEvalCaseFromRunRequest request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.eval.v1.Eval> responseObserver) {
      io.grpc.stub.ClientCalls.asyncUnaryCall(
          getChannel().newCall(getAddCaseFromRunMethod(), getCallOptions()), request, responseObserver);
    }

    /**
     * <pre>
     * Add a case written from fields, as a person types one: what someone
     * asks, what a good answer does and, optionally, what it must not do. It
     * becomes `&lt;case&gt;/prompt.md` (the question, behind an empty frontmatter
     * block, so the case lists no tools and a try grants it none) and
     * `&lt;case&gt;/graders/criteria.md` (an `llm` rubric of the PASS line and the
     * FAIL line), added to the agent's evals as a new version holding the
     * current version's files and the case. Makes the agent's evals when this
     * is their first case.
     * Error Cases:
     * - INVALID_ARGUMENT: a field breaks its rules, or the case name is one
     *   the suite's root keeps for itself (`mocks`, `results`)
     * - NOT_FOUND: no such agent
     * - PERMISSION_DENIED: the caller may not edit the agent
     * - ALREADY_EXISTS: the evals already hold a case of that name
     * </pre>
     */
    public void addCase(ai.stigmer.agentic.eval.v1.AddEvalCaseRequest request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.eval.v1.Eval> responseObserver) {
      io.grpc.stub.ClientCalls.asyncUnaryCall(
          getChannel().newCall(getAddCaseMethod(), getCallOptions()), request, responseObserver);
    }

    /**
     * <pre>
     * Remove one case from an agent's evals, as a new version holding every
     * other case and file. Removing the last case leaves a version with no
     * cases; the history is kept.
     * Error Cases:
     * - NOT_FOUND: no such agent, the agent has no evals (the reason
     *   AGENT_HAS_NO_EVALS, metadata `agent`, its id), or they hold no case
     *   of that name
     * - PERMISSION_DENIED: the caller may not edit the agent
     * </pre>
     */
    public void removeCase(ai.stigmer.agentic.eval.v1.RemoveEvalCaseRequest request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.eval.v1.Eval> responseObserver) {
      io.grpc.stub.ClientCalls.asyncUnaryCall(
          getChannel().newCall(getRemoveCaseMethod(), getCallOptions()), request, responseObserver);
    }

    /**
     * <pre>
     * Mint a short-lived, single-use upload URL for staging an eval archive
     * that exceeds the gRPC message-size cap (10MB). Flow:
     * 1. createArtifactUploadUrl(agent, size_bytes) → { url, artifact_upload_ref }
     * 2. HTTP PUT the ZIP bytes to url
     * 3. push(PushEvalRequest{ agent, artifact_upload_ref })
     * </pre>
     */
    public void createArtifactUploadUrl(ai.stigmer.agentic.eval.v1.CreateEvalArtifactUploadUrlRequest request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.eval.v1.EvalArtifactUploadUrl> responseObserver) {
      io.grpc.stub.ClientCalls.asyncUnaryCall(
          getChannel().newCall(getCreateArtifactUploadUrlMethod(), getCallOptions()), request, responseObserver);
    }
  }

  /**
   * A stub to allow clients to do synchronous rpc calls to service EvalCommandController.
   * <pre>
   * EvalCommandController handles write operations for an agent's evals:
   * every agent keeps one set, made by its first push or case and deleted
   * with the agent.
   * </pre>
   */
  public static final class EvalCommandControllerBlockingV2Stub
      extends io.grpc.stub.AbstractBlockingStub<EvalCommandControllerBlockingV2Stub> {
    private EvalCommandControllerBlockingV2Stub(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      super(channel, callOptions);
    }

    @java.lang.Override
    protected EvalCommandControllerBlockingV2Stub build(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      return new EvalCommandControllerBlockingV2Stub(channel, callOptions);
    }

    /**
     * <pre>
     * Push an evals/ folder as an agent's evals, replacing every case they
     * held: a new version. Makes the agent's evals when it has none; pushing
     * the folder they already hold changes nothing, and with a new tag only
     * moves the tag. The response's status lists the cases and what could
     * not be read.
     * Error Cases:
     * - INVALID_ARGUMENT: the archive is not a ZIP within the limits, or no
     *   case in it loads; the error lists the problems
     * - NOT_FOUND: no such agent
     * - FAILED_PRECONDITION: replaces is not the current version, with the
     *   reason EVALS_CHANGED and metadata `current`, the current digest
     *   (empty when the agent has none); push again from it, or with force
     * - PERMISSION_DENIED: the caller may not edit the agent
     * </pre>
     */
    public ai.stigmer.agentic.eval.v1.Eval push(ai.stigmer.agentic.eval.v1.PushEvalRequest request) throws io.grpc.StatusException {
      return io.grpc.stub.ClientCalls.blockingV2UnaryCall(
          getChannel(), getPushMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Add a case built from a run (as buildCaseFromRun builds it) to the
     * evals of the agent the run's conversation ran, as a new version
     * holding the current version's files and the case. Makes the agent's
     * evals when this is their first case.
     * Error Cases:
     * - NOT_FOUND: no such run, or its agent is gone
     * - PERMISSION_DENIED: the caller may not view the run, or may not edit
     *   its agent
     * - FAILED_PRECONDITION: the run has not ended, its conversation ran no
     *   agent, or ran in another organization than the agent's
     * - ALREADY_EXISTS: the evals already hold a case of that name
     * </pre>
     */
    public ai.stigmer.agentic.eval.v1.Eval addCaseFromRun(ai.stigmer.agentic.eval.v1.AddEvalCaseFromRunRequest request) throws io.grpc.StatusException {
      return io.grpc.stub.ClientCalls.blockingV2UnaryCall(
          getChannel(), getAddCaseFromRunMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Add a case written from fields, as a person types one: what someone
     * asks, what a good answer does and, optionally, what it must not do. It
     * becomes `&lt;case&gt;/prompt.md` (the question, behind an empty frontmatter
     * block, so the case lists no tools and a try grants it none) and
     * `&lt;case&gt;/graders/criteria.md` (an `llm` rubric of the PASS line and the
     * FAIL line), added to the agent's evals as a new version holding the
     * current version's files and the case. Makes the agent's evals when this
     * is their first case.
     * Error Cases:
     * - INVALID_ARGUMENT: a field breaks its rules, or the case name is one
     *   the suite's root keeps for itself (`mocks`, `results`)
     * - NOT_FOUND: no such agent
     * - PERMISSION_DENIED: the caller may not edit the agent
     * - ALREADY_EXISTS: the evals already hold a case of that name
     * </pre>
     */
    public ai.stigmer.agentic.eval.v1.Eval addCase(ai.stigmer.agentic.eval.v1.AddEvalCaseRequest request) throws io.grpc.StatusException {
      return io.grpc.stub.ClientCalls.blockingV2UnaryCall(
          getChannel(), getAddCaseMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Remove one case from an agent's evals, as a new version holding every
     * other case and file. Removing the last case leaves a version with no
     * cases; the history is kept.
     * Error Cases:
     * - NOT_FOUND: no such agent, the agent has no evals (the reason
     *   AGENT_HAS_NO_EVALS, metadata `agent`, its id), or they hold no case
     *   of that name
     * - PERMISSION_DENIED: the caller may not edit the agent
     * </pre>
     */
    public ai.stigmer.agentic.eval.v1.Eval removeCase(ai.stigmer.agentic.eval.v1.RemoveEvalCaseRequest request) throws io.grpc.StatusException {
      return io.grpc.stub.ClientCalls.blockingV2UnaryCall(
          getChannel(), getRemoveCaseMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Mint a short-lived, single-use upload URL for staging an eval archive
     * that exceeds the gRPC message-size cap (10MB). Flow:
     * 1. createArtifactUploadUrl(agent, size_bytes) → { url, artifact_upload_ref }
     * 2. HTTP PUT the ZIP bytes to url
     * 3. push(PushEvalRequest{ agent, artifact_upload_ref })
     * </pre>
     */
    public ai.stigmer.agentic.eval.v1.EvalArtifactUploadUrl createArtifactUploadUrl(ai.stigmer.agentic.eval.v1.CreateEvalArtifactUploadUrlRequest request) throws io.grpc.StatusException {
      return io.grpc.stub.ClientCalls.blockingV2UnaryCall(
          getChannel(), getCreateArtifactUploadUrlMethod(), getCallOptions(), request);
    }
  }

  /**
   * A stub to allow clients to do limited synchronous rpc calls to service EvalCommandController.
   * <pre>
   * EvalCommandController handles write operations for an agent's evals:
   * every agent keeps one set, made by its first push or case and deleted
   * with the agent.
   * </pre>
   */
  public static final class EvalCommandControllerBlockingStub
      extends io.grpc.stub.AbstractBlockingStub<EvalCommandControllerBlockingStub> {
    private EvalCommandControllerBlockingStub(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      super(channel, callOptions);
    }

    @java.lang.Override
    protected EvalCommandControllerBlockingStub build(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      return new EvalCommandControllerBlockingStub(channel, callOptions);
    }

    /**
     * <pre>
     * Push an evals/ folder as an agent's evals, replacing every case they
     * held: a new version. Makes the agent's evals when it has none; pushing
     * the folder they already hold changes nothing, and with a new tag only
     * moves the tag. The response's status lists the cases and what could
     * not be read.
     * Error Cases:
     * - INVALID_ARGUMENT: the archive is not a ZIP within the limits, or no
     *   case in it loads; the error lists the problems
     * - NOT_FOUND: no such agent
     * - FAILED_PRECONDITION: replaces is not the current version, with the
     *   reason EVALS_CHANGED and metadata `current`, the current digest
     *   (empty when the agent has none); push again from it, or with force
     * - PERMISSION_DENIED: the caller may not edit the agent
     * </pre>
     */
    public ai.stigmer.agentic.eval.v1.Eval push(ai.stigmer.agentic.eval.v1.PushEvalRequest request) {
      return io.grpc.stub.ClientCalls.blockingUnaryCall(
          getChannel(), getPushMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Add a case built from a run (as buildCaseFromRun builds it) to the
     * evals of the agent the run's conversation ran, as a new version
     * holding the current version's files and the case. Makes the agent's
     * evals when this is their first case.
     * Error Cases:
     * - NOT_FOUND: no such run, or its agent is gone
     * - PERMISSION_DENIED: the caller may not view the run, or may not edit
     *   its agent
     * - FAILED_PRECONDITION: the run has not ended, its conversation ran no
     *   agent, or ran in another organization than the agent's
     * - ALREADY_EXISTS: the evals already hold a case of that name
     * </pre>
     */
    public ai.stigmer.agentic.eval.v1.Eval addCaseFromRun(ai.stigmer.agentic.eval.v1.AddEvalCaseFromRunRequest request) {
      return io.grpc.stub.ClientCalls.blockingUnaryCall(
          getChannel(), getAddCaseFromRunMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Add a case written from fields, as a person types one: what someone
     * asks, what a good answer does and, optionally, what it must not do. It
     * becomes `&lt;case&gt;/prompt.md` (the question, behind an empty frontmatter
     * block, so the case lists no tools and a try grants it none) and
     * `&lt;case&gt;/graders/criteria.md` (an `llm` rubric of the PASS line and the
     * FAIL line), added to the agent's evals as a new version holding the
     * current version's files and the case. Makes the agent's evals when this
     * is their first case.
     * Error Cases:
     * - INVALID_ARGUMENT: a field breaks its rules, or the case name is one
     *   the suite's root keeps for itself (`mocks`, `results`)
     * - NOT_FOUND: no such agent
     * - PERMISSION_DENIED: the caller may not edit the agent
     * - ALREADY_EXISTS: the evals already hold a case of that name
     * </pre>
     */
    public ai.stigmer.agentic.eval.v1.Eval addCase(ai.stigmer.agentic.eval.v1.AddEvalCaseRequest request) {
      return io.grpc.stub.ClientCalls.blockingUnaryCall(
          getChannel(), getAddCaseMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Remove one case from an agent's evals, as a new version holding every
     * other case and file. Removing the last case leaves a version with no
     * cases; the history is kept.
     * Error Cases:
     * - NOT_FOUND: no such agent, the agent has no evals (the reason
     *   AGENT_HAS_NO_EVALS, metadata `agent`, its id), or they hold no case
     *   of that name
     * - PERMISSION_DENIED: the caller may not edit the agent
     * </pre>
     */
    public ai.stigmer.agentic.eval.v1.Eval removeCase(ai.stigmer.agentic.eval.v1.RemoveEvalCaseRequest request) {
      return io.grpc.stub.ClientCalls.blockingUnaryCall(
          getChannel(), getRemoveCaseMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Mint a short-lived, single-use upload URL for staging an eval archive
     * that exceeds the gRPC message-size cap (10MB). Flow:
     * 1. createArtifactUploadUrl(agent, size_bytes) → { url, artifact_upload_ref }
     * 2. HTTP PUT the ZIP bytes to url
     * 3. push(PushEvalRequest{ agent, artifact_upload_ref })
     * </pre>
     */
    public ai.stigmer.agentic.eval.v1.EvalArtifactUploadUrl createArtifactUploadUrl(ai.stigmer.agentic.eval.v1.CreateEvalArtifactUploadUrlRequest request) {
      return io.grpc.stub.ClientCalls.blockingUnaryCall(
          getChannel(), getCreateArtifactUploadUrlMethod(), getCallOptions(), request);
    }
  }

  /**
   * A stub to allow clients to do ListenableFuture-style rpc calls to service EvalCommandController.
   * <pre>
   * EvalCommandController handles write operations for an agent's evals:
   * every agent keeps one set, made by its first push or case and deleted
   * with the agent.
   * </pre>
   */
  public static final class EvalCommandControllerFutureStub
      extends io.grpc.stub.AbstractFutureStub<EvalCommandControllerFutureStub> {
    private EvalCommandControllerFutureStub(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      super(channel, callOptions);
    }

    @java.lang.Override
    protected EvalCommandControllerFutureStub build(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      return new EvalCommandControllerFutureStub(channel, callOptions);
    }

    /**
     * <pre>
     * Push an evals/ folder as an agent's evals, replacing every case they
     * held: a new version. Makes the agent's evals when it has none; pushing
     * the folder they already hold changes nothing, and with a new tag only
     * moves the tag. The response's status lists the cases and what could
     * not be read.
     * Error Cases:
     * - INVALID_ARGUMENT: the archive is not a ZIP within the limits, or no
     *   case in it loads; the error lists the problems
     * - NOT_FOUND: no such agent
     * - FAILED_PRECONDITION: replaces is not the current version, with the
     *   reason EVALS_CHANGED and metadata `current`, the current digest
     *   (empty when the agent has none); push again from it, or with force
     * - PERMISSION_DENIED: the caller may not edit the agent
     * </pre>
     */
    public com.google.common.util.concurrent.ListenableFuture<ai.stigmer.agentic.eval.v1.Eval> push(
        ai.stigmer.agentic.eval.v1.PushEvalRequest request) {
      return io.grpc.stub.ClientCalls.futureUnaryCall(
          getChannel().newCall(getPushMethod(), getCallOptions()), request);
    }

    /**
     * <pre>
     * Add a case built from a run (as buildCaseFromRun builds it) to the
     * evals of the agent the run's conversation ran, as a new version
     * holding the current version's files and the case. Makes the agent's
     * evals when this is their first case.
     * Error Cases:
     * - NOT_FOUND: no such run, or its agent is gone
     * - PERMISSION_DENIED: the caller may not view the run, or may not edit
     *   its agent
     * - FAILED_PRECONDITION: the run has not ended, its conversation ran no
     *   agent, or ran in another organization than the agent's
     * - ALREADY_EXISTS: the evals already hold a case of that name
     * </pre>
     */
    public com.google.common.util.concurrent.ListenableFuture<ai.stigmer.agentic.eval.v1.Eval> addCaseFromRun(
        ai.stigmer.agentic.eval.v1.AddEvalCaseFromRunRequest request) {
      return io.grpc.stub.ClientCalls.futureUnaryCall(
          getChannel().newCall(getAddCaseFromRunMethod(), getCallOptions()), request);
    }

    /**
     * <pre>
     * Add a case written from fields, as a person types one: what someone
     * asks, what a good answer does and, optionally, what it must not do. It
     * becomes `&lt;case&gt;/prompt.md` (the question, behind an empty frontmatter
     * block, so the case lists no tools and a try grants it none) and
     * `&lt;case&gt;/graders/criteria.md` (an `llm` rubric of the PASS line and the
     * FAIL line), added to the agent's evals as a new version holding the
     * current version's files and the case. Makes the agent's evals when this
     * is their first case.
     * Error Cases:
     * - INVALID_ARGUMENT: a field breaks its rules, or the case name is one
     *   the suite's root keeps for itself (`mocks`, `results`)
     * - NOT_FOUND: no such agent
     * - PERMISSION_DENIED: the caller may not edit the agent
     * - ALREADY_EXISTS: the evals already hold a case of that name
     * </pre>
     */
    public com.google.common.util.concurrent.ListenableFuture<ai.stigmer.agentic.eval.v1.Eval> addCase(
        ai.stigmer.agentic.eval.v1.AddEvalCaseRequest request) {
      return io.grpc.stub.ClientCalls.futureUnaryCall(
          getChannel().newCall(getAddCaseMethod(), getCallOptions()), request);
    }

    /**
     * <pre>
     * Remove one case from an agent's evals, as a new version holding every
     * other case and file. Removing the last case leaves a version with no
     * cases; the history is kept.
     * Error Cases:
     * - NOT_FOUND: no such agent, the agent has no evals (the reason
     *   AGENT_HAS_NO_EVALS, metadata `agent`, its id), or they hold no case
     *   of that name
     * - PERMISSION_DENIED: the caller may not edit the agent
     * </pre>
     */
    public com.google.common.util.concurrent.ListenableFuture<ai.stigmer.agentic.eval.v1.Eval> removeCase(
        ai.stigmer.agentic.eval.v1.RemoveEvalCaseRequest request) {
      return io.grpc.stub.ClientCalls.futureUnaryCall(
          getChannel().newCall(getRemoveCaseMethod(), getCallOptions()), request);
    }

    /**
     * <pre>
     * Mint a short-lived, single-use upload URL for staging an eval archive
     * that exceeds the gRPC message-size cap (10MB). Flow:
     * 1. createArtifactUploadUrl(agent, size_bytes) → { url, artifact_upload_ref }
     * 2. HTTP PUT the ZIP bytes to url
     * 3. push(PushEvalRequest{ agent, artifact_upload_ref })
     * </pre>
     */
    public com.google.common.util.concurrent.ListenableFuture<ai.stigmer.agentic.eval.v1.EvalArtifactUploadUrl> createArtifactUploadUrl(
        ai.stigmer.agentic.eval.v1.CreateEvalArtifactUploadUrlRequest request) {
      return io.grpc.stub.ClientCalls.futureUnaryCall(
          getChannel().newCall(getCreateArtifactUploadUrlMethod(), getCallOptions()), request);
    }
  }

  private static final int METHODID_PUSH = 0;
  private static final int METHODID_ADD_CASE_FROM_RUN = 1;
  private static final int METHODID_ADD_CASE = 2;
  private static final int METHODID_REMOVE_CASE = 3;
  private static final int METHODID_CREATE_ARTIFACT_UPLOAD_URL = 4;

  private static final class MethodHandlers<Req, Resp> implements
      io.grpc.stub.ServerCalls.UnaryMethod<Req, Resp>,
      io.grpc.stub.ServerCalls.ServerStreamingMethod<Req, Resp>,
      io.grpc.stub.ServerCalls.ClientStreamingMethod<Req, Resp>,
      io.grpc.stub.ServerCalls.BidiStreamingMethod<Req, Resp> {
    private final AsyncService serviceImpl;
    private final int methodId;

    MethodHandlers(AsyncService serviceImpl, int methodId) {
      this.serviceImpl = serviceImpl;
      this.methodId = methodId;
    }

    @java.lang.Override
    @java.lang.SuppressWarnings("unchecked")
    public void invoke(Req request, io.grpc.stub.StreamObserver<Resp> responseObserver) {
      switch (methodId) {
        case METHODID_PUSH:
          serviceImpl.push((ai.stigmer.agentic.eval.v1.PushEvalRequest) request,
              (io.grpc.stub.StreamObserver<ai.stigmer.agentic.eval.v1.Eval>) responseObserver);
          break;
        case METHODID_ADD_CASE_FROM_RUN:
          serviceImpl.addCaseFromRun((ai.stigmer.agentic.eval.v1.AddEvalCaseFromRunRequest) request,
              (io.grpc.stub.StreamObserver<ai.stigmer.agentic.eval.v1.Eval>) responseObserver);
          break;
        case METHODID_ADD_CASE:
          serviceImpl.addCase((ai.stigmer.agentic.eval.v1.AddEvalCaseRequest) request,
              (io.grpc.stub.StreamObserver<ai.stigmer.agentic.eval.v1.Eval>) responseObserver);
          break;
        case METHODID_REMOVE_CASE:
          serviceImpl.removeCase((ai.stigmer.agentic.eval.v1.RemoveEvalCaseRequest) request,
              (io.grpc.stub.StreamObserver<ai.stigmer.agentic.eval.v1.Eval>) responseObserver);
          break;
        case METHODID_CREATE_ARTIFACT_UPLOAD_URL:
          serviceImpl.createArtifactUploadUrl((ai.stigmer.agentic.eval.v1.CreateEvalArtifactUploadUrlRequest) request,
              (io.grpc.stub.StreamObserver<ai.stigmer.agentic.eval.v1.EvalArtifactUploadUrl>) responseObserver);
          break;
        default:
          throw new AssertionError();
      }
    }

    @java.lang.Override
    @java.lang.SuppressWarnings("unchecked")
    public io.grpc.stub.StreamObserver<Req> invoke(
        io.grpc.stub.StreamObserver<Resp> responseObserver) {
      switch (methodId) {
        default:
          throw new AssertionError();
      }
    }
  }

  public static final io.grpc.ServerServiceDefinition bindService(AsyncService service) {
    return io.grpc.ServerServiceDefinition.builder(getServiceDescriptor())
        .addMethod(
          getPushMethod(),
          io.grpc.stub.ServerCalls.asyncUnaryCall(
            new MethodHandlers<
              ai.stigmer.agentic.eval.v1.PushEvalRequest,
              ai.stigmer.agentic.eval.v1.Eval>(
                service, METHODID_PUSH)))
        .addMethod(
          getAddCaseFromRunMethod(),
          io.grpc.stub.ServerCalls.asyncUnaryCall(
            new MethodHandlers<
              ai.stigmer.agentic.eval.v1.AddEvalCaseFromRunRequest,
              ai.stigmer.agentic.eval.v1.Eval>(
                service, METHODID_ADD_CASE_FROM_RUN)))
        .addMethod(
          getAddCaseMethod(),
          io.grpc.stub.ServerCalls.asyncUnaryCall(
            new MethodHandlers<
              ai.stigmer.agentic.eval.v1.AddEvalCaseRequest,
              ai.stigmer.agentic.eval.v1.Eval>(
                service, METHODID_ADD_CASE)))
        .addMethod(
          getRemoveCaseMethod(),
          io.grpc.stub.ServerCalls.asyncUnaryCall(
            new MethodHandlers<
              ai.stigmer.agentic.eval.v1.RemoveEvalCaseRequest,
              ai.stigmer.agentic.eval.v1.Eval>(
                service, METHODID_REMOVE_CASE)))
        .addMethod(
          getCreateArtifactUploadUrlMethod(),
          io.grpc.stub.ServerCalls.asyncUnaryCall(
            new MethodHandlers<
              ai.stigmer.agentic.eval.v1.CreateEvalArtifactUploadUrlRequest,
              ai.stigmer.agentic.eval.v1.EvalArtifactUploadUrl>(
                service, METHODID_CREATE_ARTIFACT_UPLOAD_URL)))
        .build();
  }

  private static abstract class EvalCommandControllerBaseDescriptorSupplier
      implements io.grpc.protobuf.ProtoFileDescriptorSupplier, io.grpc.protobuf.ProtoServiceDescriptorSupplier {
    EvalCommandControllerBaseDescriptorSupplier() {}

    @java.lang.Override
    public com.google.protobuf.Descriptors.FileDescriptor getFileDescriptor() {
      return ai.stigmer.agentic.eval.v1.CommandProto.getDescriptor();
    }

    @java.lang.Override
    public com.google.protobuf.Descriptors.ServiceDescriptor getServiceDescriptor() {
      return getFileDescriptor().findServiceByName("EvalCommandController");
    }
  }

  private static final class EvalCommandControllerFileDescriptorSupplier
      extends EvalCommandControllerBaseDescriptorSupplier {
    EvalCommandControllerFileDescriptorSupplier() {}
  }

  private static final class EvalCommandControllerMethodDescriptorSupplier
      extends EvalCommandControllerBaseDescriptorSupplier
      implements io.grpc.protobuf.ProtoMethodDescriptorSupplier {
    private final java.lang.String methodName;

    EvalCommandControllerMethodDescriptorSupplier(java.lang.String methodName) {
      this.methodName = methodName;
    }

    @java.lang.Override
    public com.google.protobuf.Descriptors.MethodDescriptor getMethodDescriptor() {
      return getServiceDescriptor().findMethodByName(methodName);
    }
  }

  private static volatile io.grpc.ServiceDescriptor serviceDescriptor;

  public static io.grpc.ServiceDescriptor getServiceDescriptor() {
    io.grpc.ServiceDescriptor result = serviceDescriptor;
    if (result == null) {
      synchronized (EvalCommandControllerGrpc.class) {
        result = serviceDescriptor;
        if (result == null) {
          serviceDescriptor = result = io.grpc.ServiceDescriptor.newBuilder(SERVICE_NAME)
              .setSchemaDescriptor(new EvalCommandControllerFileDescriptorSupplier())
              .addMethod(getPushMethod())
              .addMethod(getAddCaseFromRunMethod())
              .addMethod(getAddCaseMethod())
              .addMethod(getRemoveCaseMethod())
              .addMethod(getCreateArtifactUploadUrlMethod())
              .build();
        }
      }
    }
    return result;
  }
}
