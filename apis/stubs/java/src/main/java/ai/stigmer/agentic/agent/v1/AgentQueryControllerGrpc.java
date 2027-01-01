package ai.stigmer.agentic.agent.v1;

import static io.grpc.MethodDescriptor.generateFullMethodName;

/**
 * <pre>
 * AgentQueryController handles read operations for AI agents.
 * </pre>
 */
@io.grpc.stub.annotations.GrpcGenerated
public final class AgentQueryControllerGrpc {

  private AgentQueryControllerGrpc() {}

  public static final java.lang.String SERVICE_NAME = "ai.stigmer.agentic.agent.v1.AgentQueryController";

  // Static method descriptors that strictly reflect the proto.
  private static volatile io.grpc.MethodDescriptor<ai.stigmer.agentic.agent.v1.AgentId,
      ai.stigmer.agentic.agent.v1.Agent> getGetMethod;

  @io.grpc.stub.annotations.RpcMethod(
      fullMethodName = SERVICE_NAME + '/' + "get",
      requestType = ai.stigmer.agentic.agent.v1.AgentId.class,
      responseType = ai.stigmer.agentic.agent.v1.Agent.class,
      methodType = io.grpc.MethodDescriptor.MethodType.UNARY)
  public static io.grpc.MethodDescriptor<ai.stigmer.agentic.agent.v1.AgentId,
      ai.stigmer.agentic.agent.v1.Agent> getGetMethod() {
    io.grpc.MethodDescriptor<ai.stigmer.agentic.agent.v1.AgentId, ai.stigmer.agentic.agent.v1.Agent> getGetMethod;
    if ((getGetMethod = AgentQueryControllerGrpc.getGetMethod) == null) {
      synchronized (AgentQueryControllerGrpc.class) {
        if ((getGetMethod = AgentQueryControllerGrpc.getGetMethod) == null) {
          AgentQueryControllerGrpc.getGetMethod = getGetMethod =
              io.grpc.MethodDescriptor.<ai.stigmer.agentic.agent.v1.AgentId, ai.stigmer.agentic.agent.v1.Agent>newBuilder()
              .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
              .setFullMethodName(generateFullMethodName(SERVICE_NAME, "get"))
              .setSampledToLocalTracing(true)
              .setRequestMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.agent.v1.AgentId.getDefaultInstance()))
              .setResponseMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.agent.v1.Agent.getDefaultInstance()))
              .setSchemaDescriptor(new AgentQueryControllerMethodDescriptorSupplier("get"))
              .build();
        }
      }
    }
    return getGetMethod;
  }

  private static volatile io.grpc.MethodDescriptor<ai.stigmer.commons.apiresource.ApiResourceReference,
      ai.stigmer.agentic.agent.v1.Agent> getGetByReferenceMethod;

  @io.grpc.stub.annotations.RpcMethod(
      fullMethodName = SERVICE_NAME + '/' + "getByReference",
      requestType = ai.stigmer.commons.apiresource.ApiResourceReference.class,
      responseType = ai.stigmer.agentic.agent.v1.Agent.class,
      methodType = io.grpc.MethodDescriptor.MethodType.UNARY)
  public static io.grpc.MethodDescriptor<ai.stigmer.commons.apiresource.ApiResourceReference,
      ai.stigmer.agentic.agent.v1.Agent> getGetByReferenceMethod() {
    io.grpc.MethodDescriptor<ai.stigmer.commons.apiresource.ApiResourceReference, ai.stigmer.agentic.agent.v1.Agent> getGetByReferenceMethod;
    if ((getGetByReferenceMethod = AgentQueryControllerGrpc.getGetByReferenceMethod) == null) {
      synchronized (AgentQueryControllerGrpc.class) {
        if ((getGetByReferenceMethod = AgentQueryControllerGrpc.getGetByReferenceMethod) == null) {
          AgentQueryControllerGrpc.getGetByReferenceMethod = getGetByReferenceMethod =
              io.grpc.MethodDescriptor.<ai.stigmer.commons.apiresource.ApiResourceReference, ai.stigmer.agentic.agent.v1.Agent>newBuilder()
              .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
              .setFullMethodName(generateFullMethodName(SERVICE_NAME, "getByReference"))
              .setSampledToLocalTracing(true)
              .setRequestMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.commons.apiresource.ApiResourceReference.getDefaultInstance()))
              .setResponseMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.agent.v1.Agent.getDefaultInstance()))
              .setSchemaDescriptor(new AgentQueryControllerMethodDescriptorSupplier("getByReference"))
              .build();
        }
      }
    }
    return getGetByReferenceMethod;
  }

  private static volatile io.grpc.MethodDescriptor<ai.stigmer.agentic.agent.v1.ListAgentsRequest,
      ai.stigmer.agentic.agent.v1.AgentList> getListMethod;

  @io.grpc.stub.annotations.RpcMethod(
      fullMethodName = SERVICE_NAME + '/' + "list",
      requestType = ai.stigmer.agentic.agent.v1.ListAgentsRequest.class,
      responseType = ai.stigmer.agentic.agent.v1.AgentList.class,
      methodType = io.grpc.MethodDescriptor.MethodType.UNARY)
  public static io.grpc.MethodDescriptor<ai.stigmer.agentic.agent.v1.ListAgentsRequest,
      ai.stigmer.agentic.agent.v1.AgentList> getListMethod() {
    io.grpc.MethodDescriptor<ai.stigmer.agentic.agent.v1.ListAgentsRequest, ai.stigmer.agentic.agent.v1.AgentList> getListMethod;
    if ((getListMethod = AgentQueryControllerGrpc.getListMethod) == null) {
      synchronized (AgentQueryControllerGrpc.class) {
        if ((getListMethod = AgentQueryControllerGrpc.getListMethod) == null) {
          AgentQueryControllerGrpc.getListMethod = getListMethod =
              io.grpc.MethodDescriptor.<ai.stigmer.agentic.agent.v1.ListAgentsRequest, ai.stigmer.agentic.agent.v1.AgentList>newBuilder()
              .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
              .setFullMethodName(generateFullMethodName(SERVICE_NAME, "list"))
              .setSampledToLocalTracing(true)
              .setRequestMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.agent.v1.ListAgentsRequest.getDefaultInstance()))
              .setResponseMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.agent.v1.AgentList.getDefaultInstance()))
              .setSchemaDescriptor(new AgentQueryControllerMethodDescriptorSupplier("list"))
              .build();
        }
      }
    }
    return getListMethod;
  }

  private static volatile io.grpc.MethodDescriptor<ai.stigmer.agentic.agent.v1.ListAgentsBySubagentRequest,
      ai.stigmer.agentic.agent.v1.AgentList> getListBySubagentMethod;

  @io.grpc.stub.annotations.RpcMethod(
      fullMethodName = SERVICE_NAME + '/' + "listBySubagent",
      requestType = ai.stigmer.agentic.agent.v1.ListAgentsBySubagentRequest.class,
      responseType = ai.stigmer.agentic.agent.v1.AgentList.class,
      methodType = io.grpc.MethodDescriptor.MethodType.UNARY)
  public static io.grpc.MethodDescriptor<ai.stigmer.agentic.agent.v1.ListAgentsBySubagentRequest,
      ai.stigmer.agentic.agent.v1.AgentList> getListBySubagentMethod() {
    io.grpc.MethodDescriptor<ai.stigmer.agentic.agent.v1.ListAgentsBySubagentRequest, ai.stigmer.agentic.agent.v1.AgentList> getListBySubagentMethod;
    if ((getListBySubagentMethod = AgentQueryControllerGrpc.getListBySubagentMethod) == null) {
      synchronized (AgentQueryControllerGrpc.class) {
        if ((getListBySubagentMethod = AgentQueryControllerGrpc.getListBySubagentMethod) == null) {
          AgentQueryControllerGrpc.getListBySubagentMethod = getListBySubagentMethod =
              io.grpc.MethodDescriptor.<ai.stigmer.agentic.agent.v1.ListAgentsBySubagentRequest, ai.stigmer.agentic.agent.v1.AgentList>newBuilder()
              .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
              .setFullMethodName(generateFullMethodName(SERVICE_NAME, "listBySubagent"))
              .setSampledToLocalTracing(true)
              .setRequestMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.agent.v1.ListAgentsBySubagentRequest.getDefaultInstance()))
              .setResponseMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.agent.v1.AgentList.getDefaultInstance()))
              .setSchemaDescriptor(new AgentQueryControllerMethodDescriptorSupplier("listBySubagent"))
              .build();
        }
      }
    }
    return getListBySubagentMethod;
  }

  private static volatile io.grpc.MethodDescriptor<ai.stigmer.agentic.agent.v1.ListAgentsBySkillRequest,
      ai.stigmer.agentic.agent.v1.AgentList> getListBySkillMethod;

  @io.grpc.stub.annotations.RpcMethod(
      fullMethodName = SERVICE_NAME + '/' + "listBySkill",
      requestType = ai.stigmer.agentic.agent.v1.ListAgentsBySkillRequest.class,
      responseType = ai.stigmer.agentic.agent.v1.AgentList.class,
      methodType = io.grpc.MethodDescriptor.MethodType.UNARY)
  public static io.grpc.MethodDescriptor<ai.stigmer.agentic.agent.v1.ListAgentsBySkillRequest,
      ai.stigmer.agentic.agent.v1.AgentList> getListBySkillMethod() {
    io.grpc.MethodDescriptor<ai.stigmer.agentic.agent.v1.ListAgentsBySkillRequest, ai.stigmer.agentic.agent.v1.AgentList> getListBySkillMethod;
    if ((getListBySkillMethod = AgentQueryControllerGrpc.getListBySkillMethod) == null) {
      synchronized (AgentQueryControllerGrpc.class) {
        if ((getListBySkillMethod = AgentQueryControllerGrpc.getListBySkillMethod) == null) {
          AgentQueryControllerGrpc.getListBySkillMethod = getListBySkillMethod =
              io.grpc.MethodDescriptor.<ai.stigmer.agentic.agent.v1.ListAgentsBySkillRequest, ai.stigmer.agentic.agent.v1.AgentList>newBuilder()
              .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
              .setFullMethodName(generateFullMethodName(SERVICE_NAME, "listBySkill"))
              .setSampledToLocalTracing(true)
              .setRequestMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.agent.v1.ListAgentsBySkillRequest.getDefaultInstance()))
              .setResponseMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.agent.v1.AgentList.getDefaultInstance()))
              .setSchemaDescriptor(new AgentQueryControllerMethodDescriptorSupplier("listBySkill"))
              .build();
        }
      }
    }
    return getListBySkillMethod;
  }

  private static volatile io.grpc.MethodDescriptor<ai.stigmer.agentic.agent.v1.ListAgentVersionsInput,
      ai.stigmer.agentic.agent.v1.ListAgentVersionsResponse> getListVersionsMethod;

  @io.grpc.stub.annotations.RpcMethod(
      fullMethodName = SERVICE_NAME + '/' + "listVersions",
      requestType = ai.stigmer.agentic.agent.v1.ListAgentVersionsInput.class,
      responseType = ai.stigmer.agentic.agent.v1.ListAgentVersionsResponse.class,
      methodType = io.grpc.MethodDescriptor.MethodType.UNARY)
  public static io.grpc.MethodDescriptor<ai.stigmer.agentic.agent.v1.ListAgentVersionsInput,
      ai.stigmer.agentic.agent.v1.ListAgentVersionsResponse> getListVersionsMethod() {
    io.grpc.MethodDescriptor<ai.stigmer.agentic.agent.v1.ListAgentVersionsInput, ai.stigmer.agentic.agent.v1.ListAgentVersionsResponse> getListVersionsMethod;
    if ((getListVersionsMethod = AgentQueryControllerGrpc.getListVersionsMethod) == null) {
      synchronized (AgentQueryControllerGrpc.class) {
        if ((getListVersionsMethod = AgentQueryControllerGrpc.getListVersionsMethod) == null) {
          AgentQueryControllerGrpc.getListVersionsMethod = getListVersionsMethod =
              io.grpc.MethodDescriptor.<ai.stigmer.agentic.agent.v1.ListAgentVersionsInput, ai.stigmer.agentic.agent.v1.ListAgentVersionsResponse>newBuilder()
              .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
              .setFullMethodName(generateFullMethodName(SERVICE_NAME, "listVersions"))
              .setSampledToLocalTracing(true)
              .setRequestMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.agent.v1.ListAgentVersionsInput.getDefaultInstance()))
              .setResponseMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.agent.v1.ListAgentVersionsResponse.getDefaultInstance()))
              .setSchemaDescriptor(new AgentQueryControllerMethodDescriptorSupplier("listVersions"))
              .build();
        }
      }
    }
    return getListVersionsMethod;
  }

  private static volatile io.grpc.MethodDescriptor<ai.stigmer.agentic.agent.v1.GetAgentVersionInput,
      ai.stigmer.agentic.agent.v1.AgentVersionEntry> getGetVersionMethod;

  @io.grpc.stub.annotations.RpcMethod(
      fullMethodName = SERVICE_NAME + '/' + "getVersion",
      requestType = ai.stigmer.agentic.agent.v1.GetAgentVersionInput.class,
      responseType = ai.stigmer.agentic.agent.v1.AgentVersionEntry.class,
      methodType = io.grpc.MethodDescriptor.MethodType.UNARY)
  public static io.grpc.MethodDescriptor<ai.stigmer.agentic.agent.v1.GetAgentVersionInput,
      ai.stigmer.agentic.agent.v1.AgentVersionEntry> getGetVersionMethod() {
    io.grpc.MethodDescriptor<ai.stigmer.agentic.agent.v1.GetAgentVersionInput, ai.stigmer.agentic.agent.v1.AgentVersionEntry> getGetVersionMethod;
    if ((getGetVersionMethod = AgentQueryControllerGrpc.getGetVersionMethod) == null) {
      synchronized (AgentQueryControllerGrpc.class) {
        if ((getGetVersionMethod = AgentQueryControllerGrpc.getGetVersionMethod) == null) {
          AgentQueryControllerGrpc.getGetVersionMethod = getGetVersionMethod =
              io.grpc.MethodDescriptor.<ai.stigmer.agentic.agent.v1.GetAgentVersionInput, ai.stigmer.agentic.agent.v1.AgentVersionEntry>newBuilder()
              .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
              .setFullMethodName(generateFullMethodName(SERVICE_NAME, "getVersion"))
              .setSampledToLocalTracing(true)
              .setRequestMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.agent.v1.GetAgentVersionInput.getDefaultInstance()))
              .setResponseMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.agent.v1.AgentVersionEntry.getDefaultInstance()))
              .setSchemaDescriptor(new AgentQueryControllerMethodDescriptorSupplier("getVersion"))
              .build();
        }
      }
    }
    return getGetVersionMethod;
  }

  private static volatile io.grpc.MethodDescriptor<ai.stigmer.agentic.agent.v1.CheckEmbeddingCoverageInput,
      ai.stigmer.agentic.agent.v1.EmbeddingCoverage> getCheckEmbeddingCoverageMethod;

  @io.grpc.stub.annotations.RpcMethod(
      fullMethodName = SERVICE_NAME + '/' + "checkEmbeddingCoverage",
      requestType = ai.stigmer.agentic.agent.v1.CheckEmbeddingCoverageInput.class,
      responseType = ai.stigmer.agentic.agent.v1.EmbeddingCoverage.class,
      methodType = io.grpc.MethodDescriptor.MethodType.UNARY)
  public static io.grpc.MethodDescriptor<ai.stigmer.agentic.agent.v1.CheckEmbeddingCoverageInput,
      ai.stigmer.agentic.agent.v1.EmbeddingCoverage> getCheckEmbeddingCoverageMethod() {
    io.grpc.MethodDescriptor<ai.stigmer.agentic.agent.v1.CheckEmbeddingCoverageInput, ai.stigmer.agentic.agent.v1.EmbeddingCoverage> getCheckEmbeddingCoverageMethod;
    if ((getCheckEmbeddingCoverageMethod = AgentQueryControllerGrpc.getCheckEmbeddingCoverageMethod) == null) {
      synchronized (AgentQueryControllerGrpc.class) {
        if ((getCheckEmbeddingCoverageMethod = AgentQueryControllerGrpc.getCheckEmbeddingCoverageMethod) == null) {
          AgentQueryControllerGrpc.getCheckEmbeddingCoverageMethod = getCheckEmbeddingCoverageMethod =
              io.grpc.MethodDescriptor.<ai.stigmer.agentic.agent.v1.CheckEmbeddingCoverageInput, ai.stigmer.agentic.agent.v1.EmbeddingCoverage>newBuilder()
              .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
              .setFullMethodName(generateFullMethodName(SERVICE_NAME, "checkEmbeddingCoverage"))
              .setSampledToLocalTracing(true)
              .setRequestMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.agent.v1.CheckEmbeddingCoverageInput.getDefaultInstance()))
              .setResponseMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.agentic.agent.v1.EmbeddingCoverage.getDefaultInstance()))
              .setSchemaDescriptor(new AgentQueryControllerMethodDescriptorSupplier("checkEmbeddingCoverage"))
              .build();
        }
      }
    }
    return getCheckEmbeddingCoverageMethod;
  }

  /**
   * Creates a new async stub that supports all call types for the service
   */
  public static AgentQueryControllerStub newStub(io.grpc.Channel channel) {
    io.grpc.stub.AbstractStub.StubFactory<AgentQueryControllerStub> factory =
      new io.grpc.stub.AbstractStub.StubFactory<AgentQueryControllerStub>() {
        @java.lang.Override
        public AgentQueryControllerStub newStub(io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
          return new AgentQueryControllerStub(channel, callOptions);
        }
      };
    return AgentQueryControllerStub.newStub(factory, channel);
  }

  /**
   * Creates a new blocking-style stub that supports all types of calls on the service
   */
  public static AgentQueryControllerBlockingV2Stub newBlockingV2Stub(
      io.grpc.Channel channel) {
    io.grpc.stub.AbstractStub.StubFactory<AgentQueryControllerBlockingV2Stub> factory =
      new io.grpc.stub.AbstractStub.StubFactory<AgentQueryControllerBlockingV2Stub>() {
        @java.lang.Override
        public AgentQueryControllerBlockingV2Stub newStub(io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
          return new AgentQueryControllerBlockingV2Stub(channel, callOptions);
        }
      };
    return AgentQueryControllerBlockingV2Stub.newStub(factory, channel);
  }

  /**
   * Creates a new blocking-style stub that supports unary and streaming output calls on the service
   */
  public static AgentQueryControllerBlockingStub newBlockingStub(
      io.grpc.Channel channel) {
    io.grpc.stub.AbstractStub.StubFactory<AgentQueryControllerBlockingStub> factory =
      new io.grpc.stub.AbstractStub.StubFactory<AgentQueryControllerBlockingStub>() {
        @java.lang.Override
        public AgentQueryControllerBlockingStub newStub(io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
          return new AgentQueryControllerBlockingStub(channel, callOptions);
        }
      };
    return AgentQueryControllerBlockingStub.newStub(factory, channel);
  }

  /**
   * Creates a new ListenableFuture-style stub that supports unary calls on the service
   */
  public static AgentQueryControllerFutureStub newFutureStub(
      io.grpc.Channel channel) {
    io.grpc.stub.AbstractStub.StubFactory<AgentQueryControllerFutureStub> factory =
      new io.grpc.stub.AbstractStub.StubFactory<AgentQueryControllerFutureStub>() {
        @java.lang.Override
        public AgentQueryControllerFutureStub newStub(io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
          return new AgentQueryControllerFutureStub(channel, callOptions);
        }
      };
    return AgentQueryControllerFutureStub.newStub(factory, channel);
  }

  /**
   * <pre>
   * AgentQueryController handles read operations for AI agents.
   * </pre>
   */
  public interface AsyncService {

    /**
     * <pre>
     * Get a single agent by ID.
     * </pre>
     */
    default void get(ai.stigmer.agentic.agent.v1.AgentId request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.Agent> responseObserver) {
      io.grpc.stub.ServerCalls.asyncUnimplementedUnaryCall(getGetMethod(), responseObserver);
    }

    /**
     * <pre>
     * Get an agent by its organization-scoped reference (org/slug) with version support.
     * Resolves a human-readable reference like "acme/web-search" to the full Agent resource.
     * Version resolution (via ApiResourceReference.version field):
     * - Empty/"latest" → Returns the current version
     * - Tag name (e.g., "stable", "v1.0") → Resolves to the version with this tag
     * - SHA256 hash (64 hex chars) → Returns the exact immutable version
     * </pre>
     */
    default void getByReference(ai.stigmer.commons.apiresource.ApiResourceReference request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.Agent> responseObserver) {
      io.grpc.stub.ServerCalls.asyncUnimplementedUnaryCall(getGetByReferenceMethod(), responseObserver);
    }

    /**
     * <pre>
     * List an organization's agents, newest first.
     * Returns the agents of the input org that the caller may view, one page
     * at a time. Search finds agents by their words; list browses them.
     * </pre>
     */
    default void list(ai.stigmer.agentic.agent.v1.ListAgentsRequest request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.AgentList> responseObserver) {
      io.grpc.stub.ServerCalls.asyncUnimplementedUnaryCall(getListMethod(), responseObserver);
    }

    /**
     * <pre>
     * List the agents of one organization that list this agent as a
     * subagent, newest first.
     * Returns the agents of the input org whose spec names agent_id among its
     * subagents, limited to those the caller may view: the agents a save of
     * this one reaches only when someone presses Update on them, and the ones
     * that keep its delete refused. Each keeps the version it was saved with.
     * </pre>
     */
    default void listBySubagent(ai.stigmer.agentic.agent.v1.ListAgentsBySubagentRequest request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.AgentList> responseObserver) {
      io.grpc.stub.ServerCalls.asyncUnimplementedUnaryCall(getListBySubagentMethod(), responseObserver);
    }

    /**
     * <pre>
     * List the agents of one organization that name this skill among their
     * skills, newest first.
     * Returns the agents of the input org whose spec names skill_id in its
     * skills, limited to those the caller may view: the agents a new version
     * of the skill reaches, and the ones that keep its delete refused. Each
     * agent's own reference says how it follows the skill: the newest
     * version, a tag, or one version held by its hash.
     * </pre>
     */
    default void listBySkill(ai.stigmer.agentic.agent.v1.ListAgentsBySkillRequest request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.AgentList> responseObserver) {
      io.grpc.stub.ServerCalls.asyncUnimplementedUnaryCall(getListBySkillMethod(), responseObserver);
    }

    /**
     * <pre>
     * List version history for an agent.
     * Returns all historical versions, newest first. Each entry carries the
     * version hash, when and by whom it was applied, its tag, its message and
     * the full spec of that version.
     * </pre>
     */
    default void listVersions(ai.stigmer.agentic.agent.v1.ListAgentVersionsInput request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.ListAgentVersionsResponse> responseObserver) {
      io.grpc.stub.ServerCalls.asyncUnimplementedUnaryCall(getListVersionsMethod(), responseObserver);
    }

    /**
     * <pre>
     * Get a specific version of an agent by its content hash.
     * Used by the runner and the server to run a turn on the version it
     * recorded (RunStatus.agent_version_hash), and by clients to
     * show what a past version said.
     * </pre>
     */
    default void getVersion(ai.stigmer.agentic.agent.v1.GetAgentVersionInput request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.AgentVersionEntry> responseObserver) {
      io.grpc.stub.ServerCalls.asyncUnimplementedUnaryCall(getGetVersionMethod(), responseObserver);
    }

    /**
     * <pre>
     * Check which of an agent's keys and sign-ins the organization's embedding
     * settings fill for the calling app user.
     * An app user (a person signed in to an organization's own product
     * through a user token its backend mints) runs an agent on the vaults the
     * organization's embedding settings name, which the app user cannot read.
     * This answers, by name only, which of the agent's keys and which tool
     * sign-ins those vaults fill, so a chat asks the app user only for what
     * they would still miss. Any other caller gets an empty answer: a run of
     * theirs never reads the embedding settings.
     * </pre>
     */
    default void checkEmbeddingCoverage(ai.stigmer.agentic.agent.v1.CheckEmbeddingCoverageInput request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.EmbeddingCoverage> responseObserver) {
      io.grpc.stub.ServerCalls.asyncUnimplementedUnaryCall(getCheckEmbeddingCoverageMethod(), responseObserver);
    }
  }

  /**
   * Base class for the server implementation of the service AgentQueryController.
   * <pre>
   * AgentQueryController handles read operations for AI agents.
   * </pre>
   */
  public static abstract class AgentQueryControllerImplBase
      implements io.grpc.BindableService, AsyncService {

    @java.lang.Override public final io.grpc.ServerServiceDefinition bindService() {
      return AgentQueryControllerGrpc.bindService(this);
    }
  }

  /**
   * A stub to allow clients to do asynchronous rpc calls to service AgentQueryController.
   * <pre>
   * AgentQueryController handles read operations for AI agents.
   * </pre>
   */
  public static final class AgentQueryControllerStub
      extends io.grpc.stub.AbstractAsyncStub<AgentQueryControllerStub> {
    private AgentQueryControllerStub(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      super(channel, callOptions);
    }

    @java.lang.Override
    protected AgentQueryControllerStub build(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      return new AgentQueryControllerStub(channel, callOptions);
    }

    /**
     * <pre>
     * Get a single agent by ID.
     * </pre>
     */
    public void get(ai.stigmer.agentic.agent.v1.AgentId request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.Agent> responseObserver) {
      io.grpc.stub.ClientCalls.asyncUnaryCall(
          getChannel().newCall(getGetMethod(), getCallOptions()), request, responseObserver);
    }

    /**
     * <pre>
     * Get an agent by its organization-scoped reference (org/slug) with version support.
     * Resolves a human-readable reference like "acme/web-search" to the full Agent resource.
     * Version resolution (via ApiResourceReference.version field):
     * - Empty/"latest" → Returns the current version
     * - Tag name (e.g., "stable", "v1.0") → Resolves to the version with this tag
     * - SHA256 hash (64 hex chars) → Returns the exact immutable version
     * </pre>
     */
    public void getByReference(ai.stigmer.commons.apiresource.ApiResourceReference request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.Agent> responseObserver) {
      io.grpc.stub.ClientCalls.asyncUnaryCall(
          getChannel().newCall(getGetByReferenceMethod(), getCallOptions()), request, responseObserver);
    }

    /**
     * <pre>
     * List an organization's agents, newest first.
     * Returns the agents of the input org that the caller may view, one page
     * at a time. Search finds agents by their words; list browses them.
     * </pre>
     */
    public void list(ai.stigmer.agentic.agent.v1.ListAgentsRequest request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.AgentList> responseObserver) {
      io.grpc.stub.ClientCalls.asyncUnaryCall(
          getChannel().newCall(getListMethod(), getCallOptions()), request, responseObserver);
    }

    /**
     * <pre>
     * List the agents of one organization that list this agent as a
     * subagent, newest first.
     * Returns the agents of the input org whose spec names agent_id among its
     * subagents, limited to those the caller may view: the agents a save of
     * this one reaches only when someone presses Update on them, and the ones
     * that keep its delete refused. Each keeps the version it was saved with.
     * </pre>
     */
    public void listBySubagent(ai.stigmer.agentic.agent.v1.ListAgentsBySubagentRequest request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.AgentList> responseObserver) {
      io.grpc.stub.ClientCalls.asyncUnaryCall(
          getChannel().newCall(getListBySubagentMethod(), getCallOptions()), request, responseObserver);
    }

    /**
     * <pre>
     * List the agents of one organization that name this skill among their
     * skills, newest first.
     * Returns the agents of the input org whose spec names skill_id in its
     * skills, limited to those the caller may view: the agents a new version
     * of the skill reaches, and the ones that keep its delete refused. Each
     * agent's own reference says how it follows the skill: the newest
     * version, a tag, or one version held by its hash.
     * </pre>
     */
    public void listBySkill(ai.stigmer.agentic.agent.v1.ListAgentsBySkillRequest request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.AgentList> responseObserver) {
      io.grpc.stub.ClientCalls.asyncUnaryCall(
          getChannel().newCall(getListBySkillMethod(), getCallOptions()), request, responseObserver);
    }

    /**
     * <pre>
     * List version history for an agent.
     * Returns all historical versions, newest first. Each entry carries the
     * version hash, when and by whom it was applied, its tag, its message and
     * the full spec of that version.
     * </pre>
     */
    public void listVersions(ai.stigmer.agentic.agent.v1.ListAgentVersionsInput request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.ListAgentVersionsResponse> responseObserver) {
      io.grpc.stub.ClientCalls.asyncUnaryCall(
          getChannel().newCall(getListVersionsMethod(), getCallOptions()), request, responseObserver);
    }

    /**
     * <pre>
     * Get a specific version of an agent by its content hash.
     * Used by the runner and the server to run a turn on the version it
     * recorded (RunStatus.agent_version_hash), and by clients to
     * show what a past version said.
     * </pre>
     */
    public void getVersion(ai.stigmer.agentic.agent.v1.GetAgentVersionInput request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.AgentVersionEntry> responseObserver) {
      io.grpc.stub.ClientCalls.asyncUnaryCall(
          getChannel().newCall(getGetVersionMethod(), getCallOptions()), request, responseObserver);
    }

    /**
     * <pre>
     * Check which of an agent's keys and sign-ins the organization's embedding
     * settings fill for the calling app user.
     * An app user (a person signed in to an organization's own product
     * through a user token its backend mints) runs an agent on the vaults the
     * organization's embedding settings name, which the app user cannot read.
     * This answers, by name only, which of the agent's keys and which tool
     * sign-ins those vaults fill, so a chat asks the app user only for what
     * they would still miss. Any other caller gets an empty answer: a run of
     * theirs never reads the embedding settings.
     * </pre>
     */
    public void checkEmbeddingCoverage(ai.stigmer.agentic.agent.v1.CheckEmbeddingCoverageInput request,
        io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.EmbeddingCoverage> responseObserver) {
      io.grpc.stub.ClientCalls.asyncUnaryCall(
          getChannel().newCall(getCheckEmbeddingCoverageMethod(), getCallOptions()), request, responseObserver);
    }
  }

  /**
   * A stub to allow clients to do synchronous rpc calls to service AgentQueryController.
   * <pre>
   * AgentQueryController handles read operations for AI agents.
   * </pre>
   */
  public static final class AgentQueryControllerBlockingV2Stub
      extends io.grpc.stub.AbstractBlockingStub<AgentQueryControllerBlockingV2Stub> {
    private AgentQueryControllerBlockingV2Stub(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      super(channel, callOptions);
    }

    @java.lang.Override
    protected AgentQueryControllerBlockingV2Stub build(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      return new AgentQueryControllerBlockingV2Stub(channel, callOptions);
    }

    /**
     * <pre>
     * Get a single agent by ID.
     * </pre>
     */
    public ai.stigmer.agentic.agent.v1.Agent get(ai.stigmer.agentic.agent.v1.AgentId request) throws io.grpc.StatusException {
      return io.grpc.stub.ClientCalls.blockingV2UnaryCall(
          getChannel(), getGetMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Get an agent by its organization-scoped reference (org/slug) with version support.
     * Resolves a human-readable reference like "acme/web-search" to the full Agent resource.
     * Version resolution (via ApiResourceReference.version field):
     * - Empty/"latest" → Returns the current version
     * - Tag name (e.g., "stable", "v1.0") → Resolves to the version with this tag
     * - SHA256 hash (64 hex chars) → Returns the exact immutable version
     * </pre>
     */
    public ai.stigmer.agentic.agent.v1.Agent getByReference(ai.stigmer.commons.apiresource.ApiResourceReference request) throws io.grpc.StatusException {
      return io.grpc.stub.ClientCalls.blockingV2UnaryCall(
          getChannel(), getGetByReferenceMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * List an organization's agents, newest first.
     * Returns the agents of the input org that the caller may view, one page
     * at a time. Search finds agents by their words; list browses them.
     * </pre>
     */
    public ai.stigmer.agentic.agent.v1.AgentList list(ai.stigmer.agentic.agent.v1.ListAgentsRequest request) throws io.grpc.StatusException {
      return io.grpc.stub.ClientCalls.blockingV2UnaryCall(
          getChannel(), getListMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * List the agents of one organization that list this agent as a
     * subagent, newest first.
     * Returns the agents of the input org whose spec names agent_id among its
     * subagents, limited to those the caller may view: the agents a save of
     * this one reaches only when someone presses Update on them, and the ones
     * that keep its delete refused. Each keeps the version it was saved with.
     * </pre>
     */
    public ai.stigmer.agentic.agent.v1.AgentList listBySubagent(ai.stigmer.agentic.agent.v1.ListAgentsBySubagentRequest request) throws io.grpc.StatusException {
      return io.grpc.stub.ClientCalls.blockingV2UnaryCall(
          getChannel(), getListBySubagentMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * List the agents of one organization that name this skill among their
     * skills, newest first.
     * Returns the agents of the input org whose spec names skill_id in its
     * skills, limited to those the caller may view: the agents a new version
     * of the skill reaches, and the ones that keep its delete refused. Each
     * agent's own reference says how it follows the skill: the newest
     * version, a tag, or one version held by its hash.
     * </pre>
     */
    public ai.stigmer.agentic.agent.v1.AgentList listBySkill(ai.stigmer.agentic.agent.v1.ListAgentsBySkillRequest request) throws io.grpc.StatusException {
      return io.grpc.stub.ClientCalls.blockingV2UnaryCall(
          getChannel(), getListBySkillMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * List version history for an agent.
     * Returns all historical versions, newest first. Each entry carries the
     * version hash, when and by whom it was applied, its tag, its message and
     * the full spec of that version.
     * </pre>
     */
    public ai.stigmer.agentic.agent.v1.ListAgentVersionsResponse listVersions(ai.stigmer.agentic.agent.v1.ListAgentVersionsInput request) throws io.grpc.StatusException {
      return io.grpc.stub.ClientCalls.blockingV2UnaryCall(
          getChannel(), getListVersionsMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Get a specific version of an agent by its content hash.
     * Used by the runner and the server to run a turn on the version it
     * recorded (RunStatus.agent_version_hash), and by clients to
     * show what a past version said.
     * </pre>
     */
    public ai.stigmer.agentic.agent.v1.AgentVersionEntry getVersion(ai.stigmer.agentic.agent.v1.GetAgentVersionInput request) throws io.grpc.StatusException {
      return io.grpc.stub.ClientCalls.blockingV2UnaryCall(
          getChannel(), getGetVersionMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Check which of an agent's keys and sign-ins the organization's embedding
     * settings fill for the calling app user.
     * An app user (a person signed in to an organization's own product
     * through a user token its backend mints) runs an agent on the vaults the
     * organization's embedding settings name, which the app user cannot read.
     * This answers, by name only, which of the agent's keys and which tool
     * sign-ins those vaults fill, so a chat asks the app user only for what
     * they would still miss. Any other caller gets an empty answer: a run of
     * theirs never reads the embedding settings.
     * </pre>
     */
    public ai.stigmer.agentic.agent.v1.EmbeddingCoverage checkEmbeddingCoverage(ai.stigmer.agentic.agent.v1.CheckEmbeddingCoverageInput request) throws io.grpc.StatusException {
      return io.grpc.stub.ClientCalls.blockingV2UnaryCall(
          getChannel(), getCheckEmbeddingCoverageMethod(), getCallOptions(), request);
    }
  }

  /**
   * A stub to allow clients to do limited synchronous rpc calls to service AgentQueryController.
   * <pre>
   * AgentQueryController handles read operations for AI agents.
   * </pre>
   */
  public static final class AgentQueryControllerBlockingStub
      extends io.grpc.stub.AbstractBlockingStub<AgentQueryControllerBlockingStub> {
    private AgentQueryControllerBlockingStub(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      super(channel, callOptions);
    }

    @java.lang.Override
    protected AgentQueryControllerBlockingStub build(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      return new AgentQueryControllerBlockingStub(channel, callOptions);
    }

    /**
     * <pre>
     * Get a single agent by ID.
     * </pre>
     */
    public ai.stigmer.agentic.agent.v1.Agent get(ai.stigmer.agentic.agent.v1.AgentId request) {
      return io.grpc.stub.ClientCalls.blockingUnaryCall(
          getChannel(), getGetMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Get an agent by its organization-scoped reference (org/slug) with version support.
     * Resolves a human-readable reference like "acme/web-search" to the full Agent resource.
     * Version resolution (via ApiResourceReference.version field):
     * - Empty/"latest" → Returns the current version
     * - Tag name (e.g., "stable", "v1.0") → Resolves to the version with this tag
     * - SHA256 hash (64 hex chars) → Returns the exact immutable version
     * </pre>
     */
    public ai.stigmer.agentic.agent.v1.Agent getByReference(ai.stigmer.commons.apiresource.ApiResourceReference request) {
      return io.grpc.stub.ClientCalls.blockingUnaryCall(
          getChannel(), getGetByReferenceMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * List an organization's agents, newest first.
     * Returns the agents of the input org that the caller may view, one page
     * at a time. Search finds agents by their words; list browses them.
     * </pre>
     */
    public ai.stigmer.agentic.agent.v1.AgentList list(ai.stigmer.agentic.agent.v1.ListAgentsRequest request) {
      return io.grpc.stub.ClientCalls.blockingUnaryCall(
          getChannel(), getListMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * List the agents of one organization that list this agent as a
     * subagent, newest first.
     * Returns the agents of the input org whose spec names agent_id among its
     * subagents, limited to those the caller may view: the agents a save of
     * this one reaches only when someone presses Update on them, and the ones
     * that keep its delete refused. Each keeps the version it was saved with.
     * </pre>
     */
    public ai.stigmer.agentic.agent.v1.AgentList listBySubagent(ai.stigmer.agentic.agent.v1.ListAgentsBySubagentRequest request) {
      return io.grpc.stub.ClientCalls.blockingUnaryCall(
          getChannel(), getListBySubagentMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * List the agents of one organization that name this skill among their
     * skills, newest first.
     * Returns the agents of the input org whose spec names skill_id in its
     * skills, limited to those the caller may view: the agents a new version
     * of the skill reaches, and the ones that keep its delete refused. Each
     * agent's own reference says how it follows the skill: the newest
     * version, a tag, or one version held by its hash.
     * </pre>
     */
    public ai.stigmer.agentic.agent.v1.AgentList listBySkill(ai.stigmer.agentic.agent.v1.ListAgentsBySkillRequest request) {
      return io.grpc.stub.ClientCalls.blockingUnaryCall(
          getChannel(), getListBySkillMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * List version history for an agent.
     * Returns all historical versions, newest first. Each entry carries the
     * version hash, when and by whom it was applied, its tag, its message and
     * the full spec of that version.
     * </pre>
     */
    public ai.stigmer.agentic.agent.v1.ListAgentVersionsResponse listVersions(ai.stigmer.agentic.agent.v1.ListAgentVersionsInput request) {
      return io.grpc.stub.ClientCalls.blockingUnaryCall(
          getChannel(), getListVersionsMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Get a specific version of an agent by its content hash.
     * Used by the runner and the server to run a turn on the version it
     * recorded (RunStatus.agent_version_hash), and by clients to
     * show what a past version said.
     * </pre>
     */
    public ai.stigmer.agentic.agent.v1.AgentVersionEntry getVersion(ai.stigmer.agentic.agent.v1.GetAgentVersionInput request) {
      return io.grpc.stub.ClientCalls.blockingUnaryCall(
          getChannel(), getGetVersionMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Check which of an agent's keys and sign-ins the organization's embedding
     * settings fill for the calling app user.
     * An app user (a person signed in to an organization's own product
     * through a user token its backend mints) runs an agent on the vaults the
     * organization's embedding settings name, which the app user cannot read.
     * This answers, by name only, which of the agent's keys and which tool
     * sign-ins those vaults fill, so a chat asks the app user only for what
     * they would still miss. Any other caller gets an empty answer: a run of
     * theirs never reads the embedding settings.
     * </pre>
     */
    public ai.stigmer.agentic.agent.v1.EmbeddingCoverage checkEmbeddingCoverage(ai.stigmer.agentic.agent.v1.CheckEmbeddingCoverageInput request) {
      return io.grpc.stub.ClientCalls.blockingUnaryCall(
          getChannel(), getCheckEmbeddingCoverageMethod(), getCallOptions(), request);
    }
  }

  /**
   * A stub to allow clients to do ListenableFuture-style rpc calls to service AgentQueryController.
   * <pre>
   * AgentQueryController handles read operations for AI agents.
   * </pre>
   */
  public static final class AgentQueryControllerFutureStub
      extends io.grpc.stub.AbstractFutureStub<AgentQueryControllerFutureStub> {
    private AgentQueryControllerFutureStub(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      super(channel, callOptions);
    }

    @java.lang.Override
    protected AgentQueryControllerFutureStub build(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      return new AgentQueryControllerFutureStub(channel, callOptions);
    }

    /**
     * <pre>
     * Get a single agent by ID.
     * </pre>
     */
    public com.google.common.util.concurrent.ListenableFuture<ai.stigmer.agentic.agent.v1.Agent> get(
        ai.stigmer.agentic.agent.v1.AgentId request) {
      return io.grpc.stub.ClientCalls.futureUnaryCall(
          getChannel().newCall(getGetMethod(), getCallOptions()), request);
    }

    /**
     * <pre>
     * Get an agent by its organization-scoped reference (org/slug) with version support.
     * Resolves a human-readable reference like "acme/web-search" to the full Agent resource.
     * Version resolution (via ApiResourceReference.version field):
     * - Empty/"latest" → Returns the current version
     * - Tag name (e.g., "stable", "v1.0") → Resolves to the version with this tag
     * - SHA256 hash (64 hex chars) → Returns the exact immutable version
     * </pre>
     */
    public com.google.common.util.concurrent.ListenableFuture<ai.stigmer.agentic.agent.v1.Agent> getByReference(
        ai.stigmer.commons.apiresource.ApiResourceReference request) {
      return io.grpc.stub.ClientCalls.futureUnaryCall(
          getChannel().newCall(getGetByReferenceMethod(), getCallOptions()), request);
    }

    /**
     * <pre>
     * List an organization's agents, newest first.
     * Returns the agents of the input org that the caller may view, one page
     * at a time. Search finds agents by their words; list browses them.
     * </pre>
     */
    public com.google.common.util.concurrent.ListenableFuture<ai.stigmer.agentic.agent.v1.AgentList> list(
        ai.stigmer.agentic.agent.v1.ListAgentsRequest request) {
      return io.grpc.stub.ClientCalls.futureUnaryCall(
          getChannel().newCall(getListMethod(), getCallOptions()), request);
    }

    /**
     * <pre>
     * List the agents of one organization that list this agent as a
     * subagent, newest first.
     * Returns the agents of the input org whose spec names agent_id among its
     * subagents, limited to those the caller may view: the agents a save of
     * this one reaches only when someone presses Update on them, and the ones
     * that keep its delete refused. Each keeps the version it was saved with.
     * </pre>
     */
    public com.google.common.util.concurrent.ListenableFuture<ai.stigmer.agentic.agent.v1.AgentList> listBySubagent(
        ai.stigmer.agentic.agent.v1.ListAgentsBySubagentRequest request) {
      return io.grpc.stub.ClientCalls.futureUnaryCall(
          getChannel().newCall(getListBySubagentMethod(), getCallOptions()), request);
    }

    /**
     * <pre>
     * List the agents of one organization that name this skill among their
     * skills, newest first.
     * Returns the agents of the input org whose spec names skill_id in its
     * skills, limited to those the caller may view: the agents a new version
     * of the skill reaches, and the ones that keep its delete refused. Each
     * agent's own reference says how it follows the skill: the newest
     * version, a tag, or one version held by its hash.
     * </pre>
     */
    public com.google.common.util.concurrent.ListenableFuture<ai.stigmer.agentic.agent.v1.AgentList> listBySkill(
        ai.stigmer.agentic.agent.v1.ListAgentsBySkillRequest request) {
      return io.grpc.stub.ClientCalls.futureUnaryCall(
          getChannel().newCall(getListBySkillMethod(), getCallOptions()), request);
    }

    /**
     * <pre>
     * List version history for an agent.
     * Returns all historical versions, newest first. Each entry carries the
     * version hash, when and by whom it was applied, its tag, its message and
     * the full spec of that version.
     * </pre>
     */
    public com.google.common.util.concurrent.ListenableFuture<ai.stigmer.agentic.agent.v1.ListAgentVersionsResponse> listVersions(
        ai.stigmer.agentic.agent.v1.ListAgentVersionsInput request) {
      return io.grpc.stub.ClientCalls.futureUnaryCall(
          getChannel().newCall(getListVersionsMethod(), getCallOptions()), request);
    }

    /**
     * <pre>
     * Get a specific version of an agent by its content hash.
     * Used by the runner and the server to run a turn on the version it
     * recorded (RunStatus.agent_version_hash), and by clients to
     * show what a past version said.
     * </pre>
     */
    public com.google.common.util.concurrent.ListenableFuture<ai.stigmer.agentic.agent.v1.AgentVersionEntry> getVersion(
        ai.stigmer.agentic.agent.v1.GetAgentVersionInput request) {
      return io.grpc.stub.ClientCalls.futureUnaryCall(
          getChannel().newCall(getGetVersionMethod(), getCallOptions()), request);
    }

    /**
     * <pre>
     * Check which of an agent's keys and sign-ins the organization's embedding
     * settings fill for the calling app user.
     * An app user (a person signed in to an organization's own product
     * through a user token its backend mints) runs an agent on the vaults the
     * organization's embedding settings name, which the app user cannot read.
     * This answers, by name only, which of the agent's keys and which tool
     * sign-ins those vaults fill, so a chat asks the app user only for what
     * they would still miss. Any other caller gets an empty answer: a run of
     * theirs never reads the embedding settings.
     * </pre>
     */
    public com.google.common.util.concurrent.ListenableFuture<ai.stigmer.agentic.agent.v1.EmbeddingCoverage> checkEmbeddingCoverage(
        ai.stigmer.agentic.agent.v1.CheckEmbeddingCoverageInput request) {
      return io.grpc.stub.ClientCalls.futureUnaryCall(
          getChannel().newCall(getCheckEmbeddingCoverageMethod(), getCallOptions()), request);
    }
  }

  private static final int METHODID_GET = 0;
  private static final int METHODID_GET_BY_REFERENCE = 1;
  private static final int METHODID_LIST = 2;
  private static final int METHODID_LIST_BY_SUBAGENT = 3;
  private static final int METHODID_LIST_BY_SKILL = 4;
  private static final int METHODID_LIST_VERSIONS = 5;
  private static final int METHODID_GET_VERSION = 6;
  private static final int METHODID_CHECK_EMBEDDING_COVERAGE = 7;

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
        case METHODID_GET:
          serviceImpl.get((ai.stigmer.agentic.agent.v1.AgentId) request,
              (io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.Agent>) responseObserver);
          break;
        case METHODID_GET_BY_REFERENCE:
          serviceImpl.getByReference((ai.stigmer.commons.apiresource.ApiResourceReference) request,
              (io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.Agent>) responseObserver);
          break;
        case METHODID_LIST:
          serviceImpl.list((ai.stigmer.agentic.agent.v1.ListAgentsRequest) request,
              (io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.AgentList>) responseObserver);
          break;
        case METHODID_LIST_BY_SUBAGENT:
          serviceImpl.listBySubagent((ai.stigmer.agentic.agent.v1.ListAgentsBySubagentRequest) request,
              (io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.AgentList>) responseObserver);
          break;
        case METHODID_LIST_BY_SKILL:
          serviceImpl.listBySkill((ai.stigmer.agentic.agent.v1.ListAgentsBySkillRequest) request,
              (io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.AgentList>) responseObserver);
          break;
        case METHODID_LIST_VERSIONS:
          serviceImpl.listVersions((ai.stigmer.agentic.agent.v1.ListAgentVersionsInput) request,
              (io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.ListAgentVersionsResponse>) responseObserver);
          break;
        case METHODID_GET_VERSION:
          serviceImpl.getVersion((ai.stigmer.agentic.agent.v1.GetAgentVersionInput) request,
              (io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.AgentVersionEntry>) responseObserver);
          break;
        case METHODID_CHECK_EMBEDDING_COVERAGE:
          serviceImpl.checkEmbeddingCoverage((ai.stigmer.agentic.agent.v1.CheckEmbeddingCoverageInput) request,
              (io.grpc.stub.StreamObserver<ai.stigmer.agentic.agent.v1.EmbeddingCoverage>) responseObserver);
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
          getGetMethod(),
          io.grpc.stub.ServerCalls.asyncUnaryCall(
            new MethodHandlers<
              ai.stigmer.agentic.agent.v1.AgentId,
              ai.stigmer.agentic.agent.v1.Agent>(
                service, METHODID_GET)))
        .addMethod(
          getGetByReferenceMethod(),
          io.grpc.stub.ServerCalls.asyncUnaryCall(
            new MethodHandlers<
              ai.stigmer.commons.apiresource.ApiResourceReference,
              ai.stigmer.agentic.agent.v1.Agent>(
                service, METHODID_GET_BY_REFERENCE)))
        .addMethod(
          getListMethod(),
          io.grpc.stub.ServerCalls.asyncUnaryCall(
            new MethodHandlers<
              ai.stigmer.agentic.agent.v1.ListAgentsRequest,
              ai.stigmer.agentic.agent.v1.AgentList>(
                service, METHODID_LIST)))
        .addMethod(
          getListBySubagentMethod(),
          io.grpc.stub.ServerCalls.asyncUnaryCall(
            new MethodHandlers<
              ai.stigmer.agentic.agent.v1.ListAgentsBySubagentRequest,
              ai.stigmer.agentic.agent.v1.AgentList>(
                service, METHODID_LIST_BY_SUBAGENT)))
        .addMethod(
          getListBySkillMethod(),
          io.grpc.stub.ServerCalls.asyncUnaryCall(
            new MethodHandlers<
              ai.stigmer.agentic.agent.v1.ListAgentsBySkillRequest,
              ai.stigmer.agentic.agent.v1.AgentList>(
                service, METHODID_LIST_BY_SKILL)))
        .addMethod(
          getListVersionsMethod(),
          io.grpc.stub.ServerCalls.asyncUnaryCall(
            new MethodHandlers<
              ai.stigmer.agentic.agent.v1.ListAgentVersionsInput,
              ai.stigmer.agentic.agent.v1.ListAgentVersionsResponse>(
                service, METHODID_LIST_VERSIONS)))
        .addMethod(
          getGetVersionMethod(),
          io.grpc.stub.ServerCalls.asyncUnaryCall(
            new MethodHandlers<
              ai.stigmer.agentic.agent.v1.GetAgentVersionInput,
              ai.stigmer.agentic.agent.v1.AgentVersionEntry>(
                service, METHODID_GET_VERSION)))
        .addMethod(
          getCheckEmbeddingCoverageMethod(),
          io.grpc.stub.ServerCalls.asyncUnaryCall(
            new MethodHandlers<
              ai.stigmer.agentic.agent.v1.CheckEmbeddingCoverageInput,
              ai.stigmer.agentic.agent.v1.EmbeddingCoverage>(
                service, METHODID_CHECK_EMBEDDING_COVERAGE)))
        .build();
  }

  private static abstract class AgentQueryControllerBaseDescriptorSupplier
      implements io.grpc.protobuf.ProtoFileDescriptorSupplier, io.grpc.protobuf.ProtoServiceDescriptorSupplier {
    AgentQueryControllerBaseDescriptorSupplier() {}

    @java.lang.Override
    public com.google.protobuf.Descriptors.FileDescriptor getFileDescriptor() {
      return ai.stigmer.agentic.agent.v1.QueryProto.getDescriptor();
    }

    @java.lang.Override
    public com.google.protobuf.Descriptors.ServiceDescriptor getServiceDescriptor() {
      return getFileDescriptor().findServiceByName("AgentQueryController");
    }
  }

  private static final class AgentQueryControllerFileDescriptorSupplier
      extends AgentQueryControllerBaseDescriptorSupplier {
    AgentQueryControllerFileDescriptorSupplier() {}
  }

  private static final class AgentQueryControllerMethodDescriptorSupplier
      extends AgentQueryControllerBaseDescriptorSupplier
      implements io.grpc.protobuf.ProtoMethodDescriptorSupplier {
    private final java.lang.String methodName;

    AgentQueryControllerMethodDescriptorSupplier(java.lang.String methodName) {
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
      synchronized (AgentQueryControllerGrpc.class) {
        result = serviceDescriptor;
        if (result == null) {
          serviceDescriptor = result = io.grpc.ServiceDescriptor.newBuilder(SERVICE_NAME)
              .setSchemaDescriptor(new AgentQueryControllerFileDescriptorSupplier())
              .addMethod(getGetMethod())
              .addMethod(getGetByReferenceMethod())
              .addMethod(getListMethod())
              .addMethod(getListBySubagentMethod())
              .addMethod(getListBySkillMethod())
              .addMethod(getListVersionsMethod())
              .addMethod(getGetVersionMethod())
              .addMethod(getCheckEmbeddingCoverageMethod())
              .build();
        }
      }
    }
    return result;
  }
}
