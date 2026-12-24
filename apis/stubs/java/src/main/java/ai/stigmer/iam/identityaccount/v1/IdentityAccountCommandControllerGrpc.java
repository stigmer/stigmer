package ai.stigmer.iam.identityaccount.v1;

import static io.grpc.MethodDescriptor.generateFullMethodName;

/**
 * <pre>
 * IdentityAccountCommandController handles write operations for identity accounts.
 * </pre>
 */
@io.grpc.stub.annotations.GrpcGenerated
public final class IdentityAccountCommandControllerGrpc {

  private IdentityAccountCommandControllerGrpc() {}

  public static final java.lang.String SERVICE_NAME = "ai.stigmer.iam.identityaccount.v1.IdentityAccountCommandController";

  // Static method descriptors that strictly reflect the proto.
  private static volatile io.grpc.MethodDescriptor<ai.stigmer.iam.identityaccount.v1.IdentityAccount,
      ai.stigmer.iam.identityaccount.v1.IdentityAccount> getCreateMethod;

  @io.grpc.stub.annotations.RpcMethod(
      fullMethodName = SERVICE_NAME + '/' + "create",
      requestType = ai.stigmer.iam.identityaccount.v1.IdentityAccount.class,
      responseType = ai.stigmer.iam.identityaccount.v1.IdentityAccount.class,
      methodType = io.grpc.MethodDescriptor.MethodType.UNARY)
  public static io.grpc.MethodDescriptor<ai.stigmer.iam.identityaccount.v1.IdentityAccount,
      ai.stigmer.iam.identityaccount.v1.IdentityAccount> getCreateMethod() {
    io.grpc.MethodDescriptor<ai.stigmer.iam.identityaccount.v1.IdentityAccount, ai.stigmer.iam.identityaccount.v1.IdentityAccount> getCreateMethod;
    if ((getCreateMethod = IdentityAccountCommandControllerGrpc.getCreateMethod) == null) {
      synchronized (IdentityAccountCommandControllerGrpc.class) {
        if ((getCreateMethod = IdentityAccountCommandControllerGrpc.getCreateMethod) == null) {
          IdentityAccountCommandControllerGrpc.getCreateMethod = getCreateMethod =
              io.grpc.MethodDescriptor.<ai.stigmer.iam.identityaccount.v1.IdentityAccount, ai.stigmer.iam.identityaccount.v1.IdentityAccount>newBuilder()
              .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
              .setFullMethodName(generateFullMethodName(SERVICE_NAME, "create"))
              .setSampledToLocalTracing(true)
              .setRequestMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.iam.identityaccount.v1.IdentityAccount.getDefaultInstance()))
              .setResponseMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.iam.identityaccount.v1.IdentityAccount.getDefaultInstance()))
              .setSchemaDescriptor(new IdentityAccountCommandControllerMethodDescriptorSupplier("create"))
              .build();
        }
      }
    }
    return getCreateMethod;
  }

  private static volatile io.grpc.MethodDescriptor<ai.stigmer.iam.identityaccount.v1.UpdateIdentityAccountInput,
      ai.stigmer.iam.identityaccount.v1.IdentityAccount> getUpdateMethod;

  @io.grpc.stub.annotations.RpcMethod(
      fullMethodName = SERVICE_NAME + '/' + "update",
      requestType = ai.stigmer.iam.identityaccount.v1.UpdateIdentityAccountInput.class,
      responseType = ai.stigmer.iam.identityaccount.v1.IdentityAccount.class,
      methodType = io.grpc.MethodDescriptor.MethodType.UNARY)
  public static io.grpc.MethodDescriptor<ai.stigmer.iam.identityaccount.v1.UpdateIdentityAccountInput,
      ai.stigmer.iam.identityaccount.v1.IdentityAccount> getUpdateMethod() {
    io.grpc.MethodDescriptor<ai.stigmer.iam.identityaccount.v1.UpdateIdentityAccountInput, ai.stigmer.iam.identityaccount.v1.IdentityAccount> getUpdateMethod;
    if ((getUpdateMethod = IdentityAccountCommandControllerGrpc.getUpdateMethod) == null) {
      synchronized (IdentityAccountCommandControllerGrpc.class) {
        if ((getUpdateMethod = IdentityAccountCommandControllerGrpc.getUpdateMethod) == null) {
          IdentityAccountCommandControllerGrpc.getUpdateMethod = getUpdateMethod =
              io.grpc.MethodDescriptor.<ai.stigmer.iam.identityaccount.v1.UpdateIdentityAccountInput, ai.stigmer.iam.identityaccount.v1.IdentityAccount>newBuilder()
              .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
              .setFullMethodName(generateFullMethodName(SERVICE_NAME, "update"))
              .setSampledToLocalTracing(true)
              .setRequestMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.iam.identityaccount.v1.UpdateIdentityAccountInput.getDefaultInstance()))
              .setResponseMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.iam.identityaccount.v1.IdentityAccount.getDefaultInstance()))
              .setSchemaDescriptor(new IdentityAccountCommandControllerMethodDescriptorSupplier("update"))
              .build();
        }
      }
    }
    return getUpdateMethod;
  }

  private static volatile io.grpc.MethodDescriptor<ai.stigmer.iam.identityaccount.v1.IdentityAccountId,
      ai.stigmer.iam.identityaccount.v1.IdentityAccount> getDeleteMethod;

  @io.grpc.stub.annotations.RpcMethod(
      fullMethodName = SERVICE_NAME + '/' + "delete",
      requestType = ai.stigmer.iam.identityaccount.v1.IdentityAccountId.class,
      responseType = ai.stigmer.iam.identityaccount.v1.IdentityAccount.class,
      methodType = io.grpc.MethodDescriptor.MethodType.UNARY)
  public static io.grpc.MethodDescriptor<ai.stigmer.iam.identityaccount.v1.IdentityAccountId,
      ai.stigmer.iam.identityaccount.v1.IdentityAccount> getDeleteMethod() {
    io.grpc.MethodDescriptor<ai.stigmer.iam.identityaccount.v1.IdentityAccountId, ai.stigmer.iam.identityaccount.v1.IdentityAccount> getDeleteMethod;
    if ((getDeleteMethod = IdentityAccountCommandControllerGrpc.getDeleteMethod) == null) {
      synchronized (IdentityAccountCommandControllerGrpc.class) {
        if ((getDeleteMethod = IdentityAccountCommandControllerGrpc.getDeleteMethod) == null) {
          IdentityAccountCommandControllerGrpc.getDeleteMethod = getDeleteMethod =
              io.grpc.MethodDescriptor.<ai.stigmer.iam.identityaccount.v1.IdentityAccountId, ai.stigmer.iam.identityaccount.v1.IdentityAccount>newBuilder()
              .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
              .setFullMethodName(generateFullMethodName(SERVICE_NAME, "delete"))
              .setSampledToLocalTracing(true)
              .setRequestMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.iam.identityaccount.v1.IdentityAccountId.getDefaultInstance()))
              .setResponseMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.iam.identityaccount.v1.IdentityAccount.getDefaultInstance()))
              .setSchemaDescriptor(new IdentityAccountCommandControllerMethodDescriptorSupplier("delete"))
              .build();
        }
      }
    }
    return getDeleteMethod;
  }

  private static volatile io.grpc.MethodDescriptor<ai.stigmer.iam.identityaccount.v1.CreateFederatedAccountInput,
      ai.stigmer.iam.identityaccount.v1.IdentityAccount> getCreateFederatedAccountMethod;

  @io.grpc.stub.annotations.RpcMethod(
      fullMethodName = SERVICE_NAME + '/' + "createFederatedAccount",
      requestType = ai.stigmer.iam.identityaccount.v1.CreateFederatedAccountInput.class,
      responseType = ai.stigmer.iam.identityaccount.v1.IdentityAccount.class,
      methodType = io.grpc.MethodDescriptor.MethodType.UNARY)
  public static io.grpc.MethodDescriptor<ai.stigmer.iam.identityaccount.v1.CreateFederatedAccountInput,
      ai.stigmer.iam.identityaccount.v1.IdentityAccount> getCreateFederatedAccountMethod() {
    io.grpc.MethodDescriptor<ai.stigmer.iam.identityaccount.v1.CreateFederatedAccountInput, ai.stigmer.iam.identityaccount.v1.IdentityAccount> getCreateFederatedAccountMethod;
    if ((getCreateFederatedAccountMethod = IdentityAccountCommandControllerGrpc.getCreateFederatedAccountMethod) == null) {
      synchronized (IdentityAccountCommandControllerGrpc.class) {
        if ((getCreateFederatedAccountMethod = IdentityAccountCommandControllerGrpc.getCreateFederatedAccountMethod) == null) {
          IdentityAccountCommandControllerGrpc.getCreateFederatedAccountMethod = getCreateFederatedAccountMethod =
              io.grpc.MethodDescriptor.<ai.stigmer.iam.identityaccount.v1.CreateFederatedAccountInput, ai.stigmer.iam.identityaccount.v1.IdentityAccount>newBuilder()
              .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
              .setFullMethodName(generateFullMethodName(SERVICE_NAME, "createFederatedAccount"))
              .setSampledToLocalTracing(true)
              .setRequestMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.iam.identityaccount.v1.CreateFederatedAccountInput.getDefaultInstance()))
              .setResponseMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.iam.identityaccount.v1.IdentityAccount.getDefaultInstance()))
              .setSchemaDescriptor(new IdentityAccountCommandControllerMethodDescriptorSupplier("createFederatedAccount"))
              .build();
        }
      }
    }
    return getCreateFederatedAccountMethod;
  }

  private static volatile io.grpc.MethodDescriptor<ai.stigmer.iam.identityaccount.v1.UpdateFederatedAccountInput,
      ai.stigmer.iam.identityaccount.v1.IdentityAccount> getUpdateFederatedAccountMethod;

  @io.grpc.stub.annotations.RpcMethod(
      fullMethodName = SERVICE_NAME + '/' + "updateFederatedAccount",
      requestType = ai.stigmer.iam.identityaccount.v1.UpdateFederatedAccountInput.class,
      responseType = ai.stigmer.iam.identityaccount.v1.IdentityAccount.class,
      methodType = io.grpc.MethodDescriptor.MethodType.UNARY)
  public static io.grpc.MethodDescriptor<ai.stigmer.iam.identityaccount.v1.UpdateFederatedAccountInput,
      ai.stigmer.iam.identityaccount.v1.IdentityAccount> getUpdateFederatedAccountMethod() {
    io.grpc.MethodDescriptor<ai.stigmer.iam.identityaccount.v1.UpdateFederatedAccountInput, ai.stigmer.iam.identityaccount.v1.IdentityAccount> getUpdateFederatedAccountMethod;
    if ((getUpdateFederatedAccountMethod = IdentityAccountCommandControllerGrpc.getUpdateFederatedAccountMethod) == null) {
      synchronized (IdentityAccountCommandControllerGrpc.class) {
        if ((getUpdateFederatedAccountMethod = IdentityAccountCommandControllerGrpc.getUpdateFederatedAccountMethod) == null) {
          IdentityAccountCommandControllerGrpc.getUpdateFederatedAccountMethod = getUpdateFederatedAccountMethod =
              io.grpc.MethodDescriptor.<ai.stigmer.iam.identityaccount.v1.UpdateFederatedAccountInput, ai.stigmer.iam.identityaccount.v1.IdentityAccount>newBuilder()
              .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
              .setFullMethodName(generateFullMethodName(SERVICE_NAME, "updateFederatedAccount"))
              .setSampledToLocalTracing(true)
              .setRequestMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.iam.identityaccount.v1.UpdateFederatedAccountInput.getDefaultInstance()))
              .setResponseMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.iam.identityaccount.v1.IdentityAccount.getDefaultInstance()))
              .setSchemaDescriptor(new IdentityAccountCommandControllerMethodDescriptorSupplier("updateFederatedAccount"))
              .build();
        }
      }
    }
    return getUpdateFederatedAccountMethod;
  }

  private static volatile io.grpc.MethodDescriptor<ai.stigmer.iam.identityaccount.v1.DeprovisionFederatedAccountInput,
      ai.stigmer.iam.identityaccount.v1.IdentityAccount> getDeprovisionFederatedAccountMethod;

  @io.grpc.stub.annotations.RpcMethod(
      fullMethodName = SERVICE_NAME + '/' + "deprovisionFederatedAccount",
      requestType = ai.stigmer.iam.identityaccount.v1.DeprovisionFederatedAccountInput.class,
      responseType = ai.stigmer.iam.identityaccount.v1.IdentityAccount.class,
      methodType = io.grpc.MethodDescriptor.MethodType.UNARY)
  public static io.grpc.MethodDescriptor<ai.stigmer.iam.identityaccount.v1.DeprovisionFederatedAccountInput,
      ai.stigmer.iam.identityaccount.v1.IdentityAccount> getDeprovisionFederatedAccountMethod() {
    io.grpc.MethodDescriptor<ai.stigmer.iam.identityaccount.v1.DeprovisionFederatedAccountInput, ai.stigmer.iam.identityaccount.v1.IdentityAccount> getDeprovisionFederatedAccountMethod;
    if ((getDeprovisionFederatedAccountMethod = IdentityAccountCommandControllerGrpc.getDeprovisionFederatedAccountMethod) == null) {
      synchronized (IdentityAccountCommandControllerGrpc.class) {
        if ((getDeprovisionFederatedAccountMethod = IdentityAccountCommandControllerGrpc.getDeprovisionFederatedAccountMethod) == null) {
          IdentityAccountCommandControllerGrpc.getDeprovisionFederatedAccountMethod = getDeprovisionFederatedAccountMethod =
              io.grpc.MethodDescriptor.<ai.stigmer.iam.identityaccount.v1.DeprovisionFederatedAccountInput, ai.stigmer.iam.identityaccount.v1.IdentityAccount>newBuilder()
              .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
              .setFullMethodName(generateFullMethodName(SERVICE_NAME, "deprovisionFederatedAccount"))
              .setSampledToLocalTracing(true)
              .setRequestMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.iam.identityaccount.v1.DeprovisionFederatedAccountInput.getDefaultInstance()))
              .setResponseMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.iam.identityaccount.v1.IdentityAccount.getDefaultInstance()))
              .setSchemaDescriptor(new IdentityAccountCommandControllerMethodDescriptorSupplier("deprovisionFederatedAccount"))
              .build();
        }
      }
    }
    return getDeprovisionFederatedAccountMethod;
  }

  private static volatile io.grpc.MethodDescriptor<ai.stigmer.iam.identityaccount.v1.CreateServiceAccountInput,
      ai.stigmer.iam.identityaccount.v1.IdentityAccount> getCreateServiceAccountMethod;

  @io.grpc.stub.annotations.RpcMethod(
      fullMethodName = SERVICE_NAME + '/' + "createServiceAccount",
      requestType = ai.stigmer.iam.identityaccount.v1.CreateServiceAccountInput.class,
      responseType = ai.stigmer.iam.identityaccount.v1.IdentityAccount.class,
      methodType = io.grpc.MethodDescriptor.MethodType.UNARY)
  public static io.grpc.MethodDescriptor<ai.stigmer.iam.identityaccount.v1.CreateServiceAccountInput,
      ai.stigmer.iam.identityaccount.v1.IdentityAccount> getCreateServiceAccountMethod() {
    io.grpc.MethodDescriptor<ai.stigmer.iam.identityaccount.v1.CreateServiceAccountInput, ai.stigmer.iam.identityaccount.v1.IdentityAccount> getCreateServiceAccountMethod;
    if ((getCreateServiceAccountMethod = IdentityAccountCommandControllerGrpc.getCreateServiceAccountMethod) == null) {
      synchronized (IdentityAccountCommandControllerGrpc.class) {
        if ((getCreateServiceAccountMethod = IdentityAccountCommandControllerGrpc.getCreateServiceAccountMethod) == null) {
          IdentityAccountCommandControllerGrpc.getCreateServiceAccountMethod = getCreateServiceAccountMethod =
              io.grpc.MethodDescriptor.<ai.stigmer.iam.identityaccount.v1.CreateServiceAccountInput, ai.stigmer.iam.identityaccount.v1.IdentityAccount>newBuilder()
              .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
              .setFullMethodName(generateFullMethodName(SERVICE_NAME, "createServiceAccount"))
              .setSampledToLocalTracing(true)
              .setRequestMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.iam.identityaccount.v1.CreateServiceAccountInput.getDefaultInstance()))
              .setResponseMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.iam.identityaccount.v1.IdentityAccount.getDefaultInstance()))
              .setSchemaDescriptor(new IdentityAccountCommandControllerMethodDescriptorSupplier("createServiceAccount"))
              .build();
        }
      }
    }
    return getCreateServiceAccountMethod;
  }

  private static volatile io.grpc.MethodDescriptor<com.google.protobuf.Empty,
      ai.stigmer.iam.identityaccount.v1.IdentityAccount> getProvisionMyAccountMethod;

  @io.grpc.stub.annotations.RpcMethod(
      fullMethodName = SERVICE_NAME + '/' + "provisionMyAccount",
      requestType = com.google.protobuf.Empty.class,
      responseType = ai.stigmer.iam.identityaccount.v1.IdentityAccount.class,
      methodType = io.grpc.MethodDescriptor.MethodType.UNARY)
  public static io.grpc.MethodDescriptor<com.google.protobuf.Empty,
      ai.stigmer.iam.identityaccount.v1.IdentityAccount> getProvisionMyAccountMethod() {
    io.grpc.MethodDescriptor<com.google.protobuf.Empty, ai.stigmer.iam.identityaccount.v1.IdentityAccount> getProvisionMyAccountMethod;
    if ((getProvisionMyAccountMethod = IdentityAccountCommandControllerGrpc.getProvisionMyAccountMethod) == null) {
      synchronized (IdentityAccountCommandControllerGrpc.class) {
        if ((getProvisionMyAccountMethod = IdentityAccountCommandControllerGrpc.getProvisionMyAccountMethod) == null) {
          IdentityAccountCommandControllerGrpc.getProvisionMyAccountMethod = getProvisionMyAccountMethod =
              io.grpc.MethodDescriptor.<com.google.protobuf.Empty, ai.stigmer.iam.identityaccount.v1.IdentityAccount>newBuilder()
              .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
              .setFullMethodName(generateFullMethodName(SERVICE_NAME, "provisionMyAccount"))
              .setSampledToLocalTracing(true)
              .setRequestMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  com.google.protobuf.Empty.getDefaultInstance()))
              .setResponseMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.iam.identityaccount.v1.IdentityAccount.getDefaultInstance()))
              .setSchemaDescriptor(new IdentityAccountCommandControllerMethodDescriptorSupplier("provisionMyAccount"))
              .build();
        }
      }
    }
    return getProvisionMyAccountMethod;
  }

  private static volatile io.grpc.MethodDescriptor<com.google.protobuf.Empty,
      ai.stigmer.iam.identityaccount.v1.IdentityAccount> getProvisionMySeparateAccountMethod;

  @io.grpc.stub.annotations.RpcMethod(
      fullMethodName = SERVICE_NAME + '/' + "provisionMySeparateAccount",
      requestType = com.google.protobuf.Empty.class,
      responseType = ai.stigmer.iam.identityaccount.v1.IdentityAccount.class,
      methodType = io.grpc.MethodDescriptor.MethodType.UNARY)
  public static io.grpc.MethodDescriptor<com.google.protobuf.Empty,
      ai.stigmer.iam.identityaccount.v1.IdentityAccount> getProvisionMySeparateAccountMethod() {
    io.grpc.MethodDescriptor<com.google.protobuf.Empty, ai.stigmer.iam.identityaccount.v1.IdentityAccount> getProvisionMySeparateAccountMethod;
    if ((getProvisionMySeparateAccountMethod = IdentityAccountCommandControllerGrpc.getProvisionMySeparateAccountMethod) == null) {
      synchronized (IdentityAccountCommandControllerGrpc.class) {
        if ((getProvisionMySeparateAccountMethod = IdentityAccountCommandControllerGrpc.getProvisionMySeparateAccountMethod) == null) {
          IdentityAccountCommandControllerGrpc.getProvisionMySeparateAccountMethod = getProvisionMySeparateAccountMethod =
              io.grpc.MethodDescriptor.<com.google.protobuf.Empty, ai.stigmer.iam.identityaccount.v1.IdentityAccount>newBuilder()
              .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
              .setFullMethodName(generateFullMethodName(SERVICE_NAME, "provisionMySeparateAccount"))
              .setSampledToLocalTracing(true)
              .setRequestMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  com.google.protobuf.Empty.getDefaultInstance()))
              .setResponseMarshaller(io.grpc.protobuf.ProtoUtils.marshaller(
                  ai.stigmer.iam.identityaccount.v1.IdentityAccount.getDefaultInstance()))
              .setSchemaDescriptor(new IdentityAccountCommandControllerMethodDescriptorSupplier("provisionMySeparateAccount"))
              .build();
        }
      }
    }
    return getProvisionMySeparateAccountMethod;
  }

  /**
   * Creates a new async stub that supports all call types for the service
   */
  public static IdentityAccountCommandControllerStub newStub(io.grpc.Channel channel) {
    io.grpc.stub.AbstractStub.StubFactory<IdentityAccountCommandControllerStub> factory =
      new io.grpc.stub.AbstractStub.StubFactory<IdentityAccountCommandControllerStub>() {
        @java.lang.Override
        public IdentityAccountCommandControllerStub newStub(io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
          return new IdentityAccountCommandControllerStub(channel, callOptions);
        }
      };
    return IdentityAccountCommandControllerStub.newStub(factory, channel);
  }

  /**
   * Creates a new blocking-style stub that supports all types of calls on the service
   */
  public static IdentityAccountCommandControllerBlockingV2Stub newBlockingV2Stub(
      io.grpc.Channel channel) {
    io.grpc.stub.AbstractStub.StubFactory<IdentityAccountCommandControllerBlockingV2Stub> factory =
      new io.grpc.stub.AbstractStub.StubFactory<IdentityAccountCommandControllerBlockingV2Stub>() {
        @java.lang.Override
        public IdentityAccountCommandControllerBlockingV2Stub newStub(io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
          return new IdentityAccountCommandControllerBlockingV2Stub(channel, callOptions);
        }
      };
    return IdentityAccountCommandControllerBlockingV2Stub.newStub(factory, channel);
  }

  /**
   * Creates a new blocking-style stub that supports unary and streaming output calls on the service
   */
  public static IdentityAccountCommandControllerBlockingStub newBlockingStub(
      io.grpc.Channel channel) {
    io.grpc.stub.AbstractStub.StubFactory<IdentityAccountCommandControllerBlockingStub> factory =
      new io.grpc.stub.AbstractStub.StubFactory<IdentityAccountCommandControllerBlockingStub>() {
        @java.lang.Override
        public IdentityAccountCommandControllerBlockingStub newStub(io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
          return new IdentityAccountCommandControllerBlockingStub(channel, callOptions);
        }
      };
    return IdentityAccountCommandControllerBlockingStub.newStub(factory, channel);
  }

  /**
   * Creates a new ListenableFuture-style stub that supports unary calls on the service
   */
  public static IdentityAccountCommandControllerFutureStub newFutureStub(
      io.grpc.Channel channel) {
    io.grpc.stub.AbstractStub.StubFactory<IdentityAccountCommandControllerFutureStub> factory =
      new io.grpc.stub.AbstractStub.StubFactory<IdentityAccountCommandControllerFutureStub>() {
        @java.lang.Override
        public IdentityAccountCommandControllerFutureStub newStub(io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
          return new IdentityAccountCommandControllerFutureStub(channel, callOptions);
        }
      };
    return IdentityAccountCommandControllerFutureStub.newStub(factory, channel);
  }

  /**
   * <pre>
   * IdentityAccountCommandController handles write operations for identity accounts.
   * </pre>
   */
  public interface AsyncService {

    /**
     * <pre>
     * Create a new identity account.
     * </pre>
     */
    default void create(ai.stigmer.iam.identityaccount.v1.IdentityAccount request,
        io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount> responseObserver) {
      io.grpc.stub.ServerCalls.asyncUnimplementedUnaryCall(getCreateMethod(), responseObserver);
    }

    /**
     * <pre>
     * Update an identity account: the fields update_mask names change, every other
     * field keeps its stored value.
     * resource.metadata.id names the identity account; apply finds one by slug. The slug
     * changes only through rename, and a mask naming a field another door
     * owns, or a path the identity account does not have, is refused with
     * INVALID_ARGUMENT naming the path.
     * An update is refused with ABORTED carrying a google.rpc.ErrorInfo detail
     * (domain "stigmer.ai"):
     *   - ETAG_MISMATCH — resource.metadata.etag is set and the identity account changed
     *     since that etag was read: read it again and make the change again.
     *     No metadata.
     *   - WRITE_CONFLICT — the identity account kept changing while the update was
     *     being saved: try again. No metadata.
     * </pre>
     */
    default void update(ai.stigmer.iam.identityaccount.v1.UpdateIdentityAccountInput request,
        io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount> responseObserver) {
      io.grpc.stub.ServerCalls.asyncUnimplementedUnaryCall(getUpdateMethod(), responseObserver);
    }

    /**
     * <pre>
     * Delete an identity account.
     * </pre>
     */
    default void delete(ai.stigmer.iam.identityaccount.v1.IdentityAccountId request,
        io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount> responseObserver) {
      io.grpc.stub.ServerCalls.asyncUnimplementedUnaryCall(getDeleteMethod(), responseObserver);
    }

    /**
     * <pre>
     * Create a federated identity account for an external platform user.
     * Called by platform backends (via API key) when a new user signs up on their
     * platform. The platform provides the user's OIDC subject identifier and profile
     * data. Under a provider in manual mode the account must exist before the user
     * can authenticate; a just-in-time provider creates it on first sign-in.
     * Returns the full identity account including its ID, which the platform uses
     * to grant roles through Grants.
     * Served by the Enterprise and Cloud editions; the open-source server
     * answers UNIMPLEMENTED.
     * Authorization: Requires can_create_identity_account on the organization
     * that owns the federation issuer.
     * </pre>
     */
    default void createFederatedAccount(ai.stigmer.iam.identityaccount.v1.CreateFederatedAccountInput request,
        io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount> responseObserver) {
      io.grpc.stub.ServerCalls.asyncUnimplementedUnaryCall(getCreateFederatedAccountMethod(), responseObserver);
    }

    /**
     * <pre>
     * Update profile fields on a federated identity account.
     * Looks up the account by natural key (federation_issuer_ref + external_sub)
     * and updates email, name, and picture. Identity keys are immutable.
     * Called by platform backends when a user's profile changes on their platform.
     * Served by the Enterprise and Cloud editions; the open-source server
     * answers UNIMPLEMENTED.
     * Authorization: Requires can_create_identity_account on the organization
     * that owns the federation issuer.
     * </pre>
     */
    default void updateFederatedAccount(ai.stigmer.iam.identityaccount.v1.UpdateFederatedAccountInput request,
        io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount> responseObserver) {
      io.grpc.stub.ServerCalls.asyncUnimplementedUnaryCall(getUpdateFederatedAccountMethod(), responseObserver);
    }

    /**
     * <pre>
     * Deprovision a federated identity account by revoking access or deleting it.
     * Looks up the account by natural key (federation_issuer_ref + external_sub).
     * When delete_account is false, revokes all its grants in the organization.
     * When delete_account is true, revokes policies and deletes the account.
     * Under a just-in-time provider, a deleted account is created again at
     * the user's next sign-in, with any role the provider grants automatically; a
     * revoked account that is kept is never granted a role at sign-in.
     * Called by platform backends during user offboarding.
     * Served by the Enterprise and Cloud editions; the open-source server
     * answers UNIMPLEMENTED.
     * Authorization: Requires can_create_identity_account on the organization
     * that owns the federation issuer.
     * </pre>
     */
    default void deprovisionFederatedAccount(ai.stigmer.iam.identityaccount.v1.DeprovisionFederatedAccountInput request,
        io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount> responseObserver) {
      io.grpc.stub.ServerCalls.asyncUnimplementedUnaryCall(getDeprovisionFederatedAccountMethod(), responseObserver);
    }

    /**
     * <pre>
     * Create a service account: an organization's own non-person account for
     * automation, holding one organization role.
     * The account belongs to `org` for its whole life. It holds `role` on the
     * organization (admin, member or viewer; never owner) and acts only through
     * API keys created for it with ApiKeyCommandController.createForServiceAccount.
     * Its name is unique among the organization's service accounts; a name in
     * use answers ALREADY_EXISTS. A server running without sign-in answers
     * FAILED_PRECONDITION, since no key could authenticate there.
     * Rename it with update, change its role through Grants, and delete
     * it with delete, which ends every key it has.
     * Authorization: Requires can_create_identity_account on the organization.
     * A service account's own key is refused.
     * </pre>
     */
    default void createServiceAccount(ai.stigmer.iam.identityaccount.v1.CreateServiceAccountInput request,
        io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount> responseObserver) {
      io.grpc.stub.ServerCalls.asyncUnimplementedUnaryCall(getCreateServiceAccountMethod(), responseObserver);
    }

    /**
     * <pre>
     * Provision the caller's own identity account.
     * The first-sign-in step every client runs when whoAmI() returns NOT_FOUND:
     * the console's identity gate, `stigmer auth login` and `stigmer auth whoami`,
     * and the SDK's ensureMyIdentityAccount. Derives the account from the
     * caller's token and the userinfo endpoint of the issuer that vouched for
     * it. Idempotent: returns the existing account on retry. A caller another
     * lane vouched for (an organization's federation issuer, a product
     * minting its users' tokens, a system lane) already has the account that
     * lane provisions, and is refused PERMISSION_DENIED.
     * A person who signs in a new way with an email that already has an
     * account is asked before a second one is made: the call is refused with
     * FAILED_PRECONDITION carrying a google.rpc.ErrorInfo detail (domain
     * "stigmer.ai"), and nothing is written:
     *   - EMAIL_HAS_ACCOUNT — the identity provider confirmed the caller's
     *     email, and another account a person signs in to already has it.
     *     Sign in the way that account was made, or call
     *     provisionMySeparateAccount to start a separate one. Metadata
     *     created_at: when the oldest such account was made, in RFC 3339.
     * A caller whose email the provider does not confirm is never refused
     * this way, so nobody learns from it that an address has an account. Nor
     * is one who already holds a role on an organization, as someone who has
     * accepted an invitation does.
     * </pre>
     */
    default void provisionMyAccount(com.google.protobuf.Empty request,
        io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount> responseObserver) {
      io.grpc.stub.ServerCalls.asyncUnimplementedUnaryCall(getProvisionMyAccountMethod(), responseObserver);
    }

    /**
     * <pre>
     * Provision the caller's own identity account, separate from any other
     * account that has their email.
     * What a client calls when provisionMyAccount was refused with
     * EMAIL_HAS_ACCOUNT and the person chose to start a new, empty account.
     * Everything else is provisionMyAccount's: the same callers are admitted,
     * the account is made from the same profile, and a retry returns the
     * existing account. The two accounts share an email and nothing else.
     * </pre>
     */
    default void provisionMySeparateAccount(com.google.protobuf.Empty request,
        io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount> responseObserver) {
      io.grpc.stub.ServerCalls.asyncUnimplementedUnaryCall(getProvisionMySeparateAccountMethod(), responseObserver);
    }
  }

  /**
   * Base class for the server implementation of the service IdentityAccountCommandController.
   * <pre>
   * IdentityAccountCommandController handles write operations for identity accounts.
   * </pre>
   */
  public static abstract class IdentityAccountCommandControllerImplBase
      implements io.grpc.BindableService, AsyncService {

    @java.lang.Override public final io.grpc.ServerServiceDefinition bindService() {
      return IdentityAccountCommandControllerGrpc.bindService(this);
    }
  }

  /**
   * A stub to allow clients to do asynchronous rpc calls to service IdentityAccountCommandController.
   * <pre>
   * IdentityAccountCommandController handles write operations for identity accounts.
   * </pre>
   */
  public static final class IdentityAccountCommandControllerStub
      extends io.grpc.stub.AbstractAsyncStub<IdentityAccountCommandControllerStub> {
    private IdentityAccountCommandControllerStub(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      super(channel, callOptions);
    }

    @java.lang.Override
    protected IdentityAccountCommandControllerStub build(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      return new IdentityAccountCommandControllerStub(channel, callOptions);
    }

    /**
     * <pre>
     * Create a new identity account.
     * </pre>
     */
    public void create(ai.stigmer.iam.identityaccount.v1.IdentityAccount request,
        io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount> responseObserver) {
      io.grpc.stub.ClientCalls.asyncUnaryCall(
          getChannel().newCall(getCreateMethod(), getCallOptions()), request, responseObserver);
    }

    /**
     * <pre>
     * Update an identity account: the fields update_mask names change, every other
     * field keeps its stored value.
     * resource.metadata.id names the identity account; apply finds one by slug. The slug
     * changes only through rename, and a mask naming a field another door
     * owns, or a path the identity account does not have, is refused with
     * INVALID_ARGUMENT naming the path.
     * An update is refused with ABORTED carrying a google.rpc.ErrorInfo detail
     * (domain "stigmer.ai"):
     *   - ETAG_MISMATCH — resource.metadata.etag is set and the identity account changed
     *     since that etag was read: read it again and make the change again.
     *     No metadata.
     *   - WRITE_CONFLICT — the identity account kept changing while the update was
     *     being saved: try again. No metadata.
     * </pre>
     */
    public void update(ai.stigmer.iam.identityaccount.v1.UpdateIdentityAccountInput request,
        io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount> responseObserver) {
      io.grpc.stub.ClientCalls.asyncUnaryCall(
          getChannel().newCall(getUpdateMethod(), getCallOptions()), request, responseObserver);
    }

    /**
     * <pre>
     * Delete an identity account.
     * </pre>
     */
    public void delete(ai.stigmer.iam.identityaccount.v1.IdentityAccountId request,
        io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount> responseObserver) {
      io.grpc.stub.ClientCalls.asyncUnaryCall(
          getChannel().newCall(getDeleteMethod(), getCallOptions()), request, responseObserver);
    }

    /**
     * <pre>
     * Create a federated identity account for an external platform user.
     * Called by platform backends (via API key) when a new user signs up on their
     * platform. The platform provides the user's OIDC subject identifier and profile
     * data. Under a provider in manual mode the account must exist before the user
     * can authenticate; a just-in-time provider creates it on first sign-in.
     * Returns the full identity account including its ID, which the platform uses
     * to grant roles through Grants.
     * Served by the Enterprise and Cloud editions; the open-source server
     * answers UNIMPLEMENTED.
     * Authorization: Requires can_create_identity_account on the organization
     * that owns the federation issuer.
     * </pre>
     */
    public void createFederatedAccount(ai.stigmer.iam.identityaccount.v1.CreateFederatedAccountInput request,
        io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount> responseObserver) {
      io.grpc.stub.ClientCalls.asyncUnaryCall(
          getChannel().newCall(getCreateFederatedAccountMethod(), getCallOptions()), request, responseObserver);
    }

    /**
     * <pre>
     * Update profile fields on a federated identity account.
     * Looks up the account by natural key (federation_issuer_ref + external_sub)
     * and updates email, name, and picture. Identity keys are immutable.
     * Called by platform backends when a user's profile changes on their platform.
     * Served by the Enterprise and Cloud editions; the open-source server
     * answers UNIMPLEMENTED.
     * Authorization: Requires can_create_identity_account on the organization
     * that owns the federation issuer.
     * </pre>
     */
    public void updateFederatedAccount(ai.stigmer.iam.identityaccount.v1.UpdateFederatedAccountInput request,
        io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount> responseObserver) {
      io.grpc.stub.ClientCalls.asyncUnaryCall(
          getChannel().newCall(getUpdateFederatedAccountMethod(), getCallOptions()), request, responseObserver);
    }

    /**
     * <pre>
     * Deprovision a federated identity account by revoking access or deleting it.
     * Looks up the account by natural key (federation_issuer_ref + external_sub).
     * When delete_account is false, revokes all its grants in the organization.
     * When delete_account is true, revokes policies and deletes the account.
     * Under a just-in-time provider, a deleted account is created again at
     * the user's next sign-in, with any role the provider grants automatically; a
     * revoked account that is kept is never granted a role at sign-in.
     * Called by platform backends during user offboarding.
     * Served by the Enterprise and Cloud editions; the open-source server
     * answers UNIMPLEMENTED.
     * Authorization: Requires can_create_identity_account on the organization
     * that owns the federation issuer.
     * </pre>
     */
    public void deprovisionFederatedAccount(ai.stigmer.iam.identityaccount.v1.DeprovisionFederatedAccountInput request,
        io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount> responseObserver) {
      io.grpc.stub.ClientCalls.asyncUnaryCall(
          getChannel().newCall(getDeprovisionFederatedAccountMethod(), getCallOptions()), request, responseObserver);
    }

    /**
     * <pre>
     * Create a service account: an organization's own non-person account for
     * automation, holding one organization role.
     * The account belongs to `org` for its whole life. It holds `role` on the
     * organization (admin, member or viewer; never owner) and acts only through
     * API keys created for it with ApiKeyCommandController.createForServiceAccount.
     * Its name is unique among the organization's service accounts; a name in
     * use answers ALREADY_EXISTS. A server running without sign-in answers
     * FAILED_PRECONDITION, since no key could authenticate there.
     * Rename it with update, change its role through Grants, and delete
     * it with delete, which ends every key it has.
     * Authorization: Requires can_create_identity_account on the organization.
     * A service account's own key is refused.
     * </pre>
     */
    public void createServiceAccount(ai.stigmer.iam.identityaccount.v1.CreateServiceAccountInput request,
        io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount> responseObserver) {
      io.grpc.stub.ClientCalls.asyncUnaryCall(
          getChannel().newCall(getCreateServiceAccountMethod(), getCallOptions()), request, responseObserver);
    }

    /**
     * <pre>
     * Provision the caller's own identity account.
     * The first-sign-in step every client runs when whoAmI() returns NOT_FOUND:
     * the console's identity gate, `stigmer auth login` and `stigmer auth whoami`,
     * and the SDK's ensureMyIdentityAccount. Derives the account from the
     * caller's token and the userinfo endpoint of the issuer that vouched for
     * it. Idempotent: returns the existing account on retry. A caller another
     * lane vouched for (an organization's federation issuer, a product
     * minting its users' tokens, a system lane) already has the account that
     * lane provisions, and is refused PERMISSION_DENIED.
     * A person who signs in a new way with an email that already has an
     * account is asked before a second one is made: the call is refused with
     * FAILED_PRECONDITION carrying a google.rpc.ErrorInfo detail (domain
     * "stigmer.ai"), and nothing is written:
     *   - EMAIL_HAS_ACCOUNT — the identity provider confirmed the caller's
     *     email, and another account a person signs in to already has it.
     *     Sign in the way that account was made, or call
     *     provisionMySeparateAccount to start a separate one. Metadata
     *     created_at: when the oldest such account was made, in RFC 3339.
     * A caller whose email the provider does not confirm is never refused
     * this way, so nobody learns from it that an address has an account. Nor
     * is one who already holds a role on an organization, as someone who has
     * accepted an invitation does.
     * </pre>
     */
    public void provisionMyAccount(com.google.protobuf.Empty request,
        io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount> responseObserver) {
      io.grpc.stub.ClientCalls.asyncUnaryCall(
          getChannel().newCall(getProvisionMyAccountMethod(), getCallOptions()), request, responseObserver);
    }

    /**
     * <pre>
     * Provision the caller's own identity account, separate from any other
     * account that has their email.
     * What a client calls when provisionMyAccount was refused with
     * EMAIL_HAS_ACCOUNT and the person chose to start a new, empty account.
     * Everything else is provisionMyAccount's: the same callers are admitted,
     * the account is made from the same profile, and a retry returns the
     * existing account. The two accounts share an email and nothing else.
     * </pre>
     */
    public void provisionMySeparateAccount(com.google.protobuf.Empty request,
        io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount> responseObserver) {
      io.grpc.stub.ClientCalls.asyncUnaryCall(
          getChannel().newCall(getProvisionMySeparateAccountMethod(), getCallOptions()), request, responseObserver);
    }
  }

  /**
   * A stub to allow clients to do synchronous rpc calls to service IdentityAccountCommandController.
   * <pre>
   * IdentityAccountCommandController handles write operations for identity accounts.
   * </pre>
   */
  public static final class IdentityAccountCommandControllerBlockingV2Stub
      extends io.grpc.stub.AbstractBlockingStub<IdentityAccountCommandControllerBlockingV2Stub> {
    private IdentityAccountCommandControllerBlockingV2Stub(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      super(channel, callOptions);
    }

    @java.lang.Override
    protected IdentityAccountCommandControllerBlockingV2Stub build(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      return new IdentityAccountCommandControllerBlockingV2Stub(channel, callOptions);
    }

    /**
     * <pre>
     * Create a new identity account.
     * </pre>
     */
    public ai.stigmer.iam.identityaccount.v1.IdentityAccount create(ai.stigmer.iam.identityaccount.v1.IdentityAccount request) throws io.grpc.StatusException {
      return io.grpc.stub.ClientCalls.blockingV2UnaryCall(
          getChannel(), getCreateMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Update an identity account: the fields update_mask names change, every other
     * field keeps its stored value.
     * resource.metadata.id names the identity account; apply finds one by slug. The slug
     * changes only through rename, and a mask naming a field another door
     * owns, or a path the identity account does not have, is refused with
     * INVALID_ARGUMENT naming the path.
     * An update is refused with ABORTED carrying a google.rpc.ErrorInfo detail
     * (domain "stigmer.ai"):
     *   - ETAG_MISMATCH — resource.metadata.etag is set and the identity account changed
     *     since that etag was read: read it again and make the change again.
     *     No metadata.
     *   - WRITE_CONFLICT — the identity account kept changing while the update was
     *     being saved: try again. No metadata.
     * </pre>
     */
    public ai.stigmer.iam.identityaccount.v1.IdentityAccount update(ai.stigmer.iam.identityaccount.v1.UpdateIdentityAccountInput request) throws io.grpc.StatusException {
      return io.grpc.stub.ClientCalls.blockingV2UnaryCall(
          getChannel(), getUpdateMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Delete an identity account.
     * </pre>
     */
    public ai.stigmer.iam.identityaccount.v1.IdentityAccount delete(ai.stigmer.iam.identityaccount.v1.IdentityAccountId request) throws io.grpc.StatusException {
      return io.grpc.stub.ClientCalls.blockingV2UnaryCall(
          getChannel(), getDeleteMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Create a federated identity account for an external platform user.
     * Called by platform backends (via API key) when a new user signs up on their
     * platform. The platform provides the user's OIDC subject identifier and profile
     * data. Under a provider in manual mode the account must exist before the user
     * can authenticate; a just-in-time provider creates it on first sign-in.
     * Returns the full identity account including its ID, which the platform uses
     * to grant roles through Grants.
     * Served by the Enterprise and Cloud editions; the open-source server
     * answers UNIMPLEMENTED.
     * Authorization: Requires can_create_identity_account on the organization
     * that owns the federation issuer.
     * </pre>
     */
    public ai.stigmer.iam.identityaccount.v1.IdentityAccount createFederatedAccount(ai.stigmer.iam.identityaccount.v1.CreateFederatedAccountInput request) throws io.grpc.StatusException {
      return io.grpc.stub.ClientCalls.blockingV2UnaryCall(
          getChannel(), getCreateFederatedAccountMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Update profile fields on a federated identity account.
     * Looks up the account by natural key (federation_issuer_ref + external_sub)
     * and updates email, name, and picture. Identity keys are immutable.
     * Called by platform backends when a user's profile changes on their platform.
     * Served by the Enterprise and Cloud editions; the open-source server
     * answers UNIMPLEMENTED.
     * Authorization: Requires can_create_identity_account on the organization
     * that owns the federation issuer.
     * </pre>
     */
    public ai.stigmer.iam.identityaccount.v1.IdentityAccount updateFederatedAccount(ai.stigmer.iam.identityaccount.v1.UpdateFederatedAccountInput request) throws io.grpc.StatusException {
      return io.grpc.stub.ClientCalls.blockingV2UnaryCall(
          getChannel(), getUpdateFederatedAccountMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Deprovision a federated identity account by revoking access or deleting it.
     * Looks up the account by natural key (federation_issuer_ref + external_sub).
     * When delete_account is false, revokes all its grants in the organization.
     * When delete_account is true, revokes policies and deletes the account.
     * Under a just-in-time provider, a deleted account is created again at
     * the user's next sign-in, with any role the provider grants automatically; a
     * revoked account that is kept is never granted a role at sign-in.
     * Called by platform backends during user offboarding.
     * Served by the Enterprise and Cloud editions; the open-source server
     * answers UNIMPLEMENTED.
     * Authorization: Requires can_create_identity_account on the organization
     * that owns the federation issuer.
     * </pre>
     */
    public ai.stigmer.iam.identityaccount.v1.IdentityAccount deprovisionFederatedAccount(ai.stigmer.iam.identityaccount.v1.DeprovisionFederatedAccountInput request) throws io.grpc.StatusException {
      return io.grpc.stub.ClientCalls.blockingV2UnaryCall(
          getChannel(), getDeprovisionFederatedAccountMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Create a service account: an organization's own non-person account for
     * automation, holding one organization role.
     * The account belongs to `org` for its whole life. It holds `role` on the
     * organization (admin, member or viewer; never owner) and acts only through
     * API keys created for it with ApiKeyCommandController.createForServiceAccount.
     * Its name is unique among the organization's service accounts; a name in
     * use answers ALREADY_EXISTS. A server running without sign-in answers
     * FAILED_PRECONDITION, since no key could authenticate there.
     * Rename it with update, change its role through Grants, and delete
     * it with delete, which ends every key it has.
     * Authorization: Requires can_create_identity_account on the organization.
     * A service account's own key is refused.
     * </pre>
     */
    public ai.stigmer.iam.identityaccount.v1.IdentityAccount createServiceAccount(ai.stigmer.iam.identityaccount.v1.CreateServiceAccountInput request) throws io.grpc.StatusException {
      return io.grpc.stub.ClientCalls.blockingV2UnaryCall(
          getChannel(), getCreateServiceAccountMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Provision the caller's own identity account.
     * The first-sign-in step every client runs when whoAmI() returns NOT_FOUND:
     * the console's identity gate, `stigmer auth login` and `stigmer auth whoami`,
     * and the SDK's ensureMyIdentityAccount. Derives the account from the
     * caller's token and the userinfo endpoint of the issuer that vouched for
     * it. Idempotent: returns the existing account on retry. A caller another
     * lane vouched for (an organization's federation issuer, a product
     * minting its users' tokens, a system lane) already has the account that
     * lane provisions, and is refused PERMISSION_DENIED.
     * A person who signs in a new way with an email that already has an
     * account is asked before a second one is made: the call is refused with
     * FAILED_PRECONDITION carrying a google.rpc.ErrorInfo detail (domain
     * "stigmer.ai"), and nothing is written:
     *   - EMAIL_HAS_ACCOUNT — the identity provider confirmed the caller's
     *     email, and another account a person signs in to already has it.
     *     Sign in the way that account was made, or call
     *     provisionMySeparateAccount to start a separate one. Metadata
     *     created_at: when the oldest such account was made, in RFC 3339.
     * A caller whose email the provider does not confirm is never refused
     * this way, so nobody learns from it that an address has an account. Nor
     * is one who already holds a role on an organization, as someone who has
     * accepted an invitation does.
     * </pre>
     */
    public ai.stigmer.iam.identityaccount.v1.IdentityAccount provisionMyAccount(com.google.protobuf.Empty request) throws io.grpc.StatusException {
      return io.grpc.stub.ClientCalls.blockingV2UnaryCall(
          getChannel(), getProvisionMyAccountMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Provision the caller's own identity account, separate from any other
     * account that has their email.
     * What a client calls when provisionMyAccount was refused with
     * EMAIL_HAS_ACCOUNT and the person chose to start a new, empty account.
     * Everything else is provisionMyAccount's: the same callers are admitted,
     * the account is made from the same profile, and a retry returns the
     * existing account. The two accounts share an email and nothing else.
     * </pre>
     */
    public ai.stigmer.iam.identityaccount.v1.IdentityAccount provisionMySeparateAccount(com.google.protobuf.Empty request) throws io.grpc.StatusException {
      return io.grpc.stub.ClientCalls.blockingV2UnaryCall(
          getChannel(), getProvisionMySeparateAccountMethod(), getCallOptions(), request);
    }
  }

  /**
   * A stub to allow clients to do limited synchronous rpc calls to service IdentityAccountCommandController.
   * <pre>
   * IdentityAccountCommandController handles write operations for identity accounts.
   * </pre>
   */
  public static final class IdentityAccountCommandControllerBlockingStub
      extends io.grpc.stub.AbstractBlockingStub<IdentityAccountCommandControllerBlockingStub> {
    private IdentityAccountCommandControllerBlockingStub(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      super(channel, callOptions);
    }

    @java.lang.Override
    protected IdentityAccountCommandControllerBlockingStub build(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      return new IdentityAccountCommandControllerBlockingStub(channel, callOptions);
    }

    /**
     * <pre>
     * Create a new identity account.
     * </pre>
     */
    public ai.stigmer.iam.identityaccount.v1.IdentityAccount create(ai.stigmer.iam.identityaccount.v1.IdentityAccount request) {
      return io.grpc.stub.ClientCalls.blockingUnaryCall(
          getChannel(), getCreateMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Update an identity account: the fields update_mask names change, every other
     * field keeps its stored value.
     * resource.metadata.id names the identity account; apply finds one by slug. The slug
     * changes only through rename, and a mask naming a field another door
     * owns, or a path the identity account does not have, is refused with
     * INVALID_ARGUMENT naming the path.
     * An update is refused with ABORTED carrying a google.rpc.ErrorInfo detail
     * (domain "stigmer.ai"):
     *   - ETAG_MISMATCH — resource.metadata.etag is set and the identity account changed
     *     since that etag was read: read it again and make the change again.
     *     No metadata.
     *   - WRITE_CONFLICT — the identity account kept changing while the update was
     *     being saved: try again. No metadata.
     * </pre>
     */
    public ai.stigmer.iam.identityaccount.v1.IdentityAccount update(ai.stigmer.iam.identityaccount.v1.UpdateIdentityAccountInput request) {
      return io.grpc.stub.ClientCalls.blockingUnaryCall(
          getChannel(), getUpdateMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Delete an identity account.
     * </pre>
     */
    public ai.stigmer.iam.identityaccount.v1.IdentityAccount delete(ai.stigmer.iam.identityaccount.v1.IdentityAccountId request) {
      return io.grpc.stub.ClientCalls.blockingUnaryCall(
          getChannel(), getDeleteMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Create a federated identity account for an external platform user.
     * Called by platform backends (via API key) when a new user signs up on their
     * platform. The platform provides the user's OIDC subject identifier and profile
     * data. Under a provider in manual mode the account must exist before the user
     * can authenticate; a just-in-time provider creates it on first sign-in.
     * Returns the full identity account including its ID, which the platform uses
     * to grant roles through Grants.
     * Served by the Enterprise and Cloud editions; the open-source server
     * answers UNIMPLEMENTED.
     * Authorization: Requires can_create_identity_account on the organization
     * that owns the federation issuer.
     * </pre>
     */
    public ai.stigmer.iam.identityaccount.v1.IdentityAccount createFederatedAccount(ai.stigmer.iam.identityaccount.v1.CreateFederatedAccountInput request) {
      return io.grpc.stub.ClientCalls.blockingUnaryCall(
          getChannel(), getCreateFederatedAccountMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Update profile fields on a federated identity account.
     * Looks up the account by natural key (federation_issuer_ref + external_sub)
     * and updates email, name, and picture. Identity keys are immutable.
     * Called by platform backends when a user's profile changes on their platform.
     * Served by the Enterprise and Cloud editions; the open-source server
     * answers UNIMPLEMENTED.
     * Authorization: Requires can_create_identity_account on the organization
     * that owns the federation issuer.
     * </pre>
     */
    public ai.stigmer.iam.identityaccount.v1.IdentityAccount updateFederatedAccount(ai.stigmer.iam.identityaccount.v1.UpdateFederatedAccountInput request) {
      return io.grpc.stub.ClientCalls.blockingUnaryCall(
          getChannel(), getUpdateFederatedAccountMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Deprovision a federated identity account by revoking access or deleting it.
     * Looks up the account by natural key (federation_issuer_ref + external_sub).
     * When delete_account is false, revokes all its grants in the organization.
     * When delete_account is true, revokes policies and deletes the account.
     * Under a just-in-time provider, a deleted account is created again at
     * the user's next sign-in, with any role the provider grants automatically; a
     * revoked account that is kept is never granted a role at sign-in.
     * Called by platform backends during user offboarding.
     * Served by the Enterprise and Cloud editions; the open-source server
     * answers UNIMPLEMENTED.
     * Authorization: Requires can_create_identity_account on the organization
     * that owns the federation issuer.
     * </pre>
     */
    public ai.stigmer.iam.identityaccount.v1.IdentityAccount deprovisionFederatedAccount(ai.stigmer.iam.identityaccount.v1.DeprovisionFederatedAccountInput request) {
      return io.grpc.stub.ClientCalls.blockingUnaryCall(
          getChannel(), getDeprovisionFederatedAccountMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Create a service account: an organization's own non-person account for
     * automation, holding one organization role.
     * The account belongs to `org` for its whole life. It holds `role` on the
     * organization (admin, member or viewer; never owner) and acts only through
     * API keys created for it with ApiKeyCommandController.createForServiceAccount.
     * Its name is unique among the organization's service accounts; a name in
     * use answers ALREADY_EXISTS. A server running without sign-in answers
     * FAILED_PRECONDITION, since no key could authenticate there.
     * Rename it with update, change its role through Grants, and delete
     * it with delete, which ends every key it has.
     * Authorization: Requires can_create_identity_account on the organization.
     * A service account's own key is refused.
     * </pre>
     */
    public ai.stigmer.iam.identityaccount.v1.IdentityAccount createServiceAccount(ai.stigmer.iam.identityaccount.v1.CreateServiceAccountInput request) {
      return io.grpc.stub.ClientCalls.blockingUnaryCall(
          getChannel(), getCreateServiceAccountMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Provision the caller's own identity account.
     * The first-sign-in step every client runs when whoAmI() returns NOT_FOUND:
     * the console's identity gate, `stigmer auth login` and `stigmer auth whoami`,
     * and the SDK's ensureMyIdentityAccount. Derives the account from the
     * caller's token and the userinfo endpoint of the issuer that vouched for
     * it. Idempotent: returns the existing account on retry. A caller another
     * lane vouched for (an organization's federation issuer, a product
     * minting its users' tokens, a system lane) already has the account that
     * lane provisions, and is refused PERMISSION_DENIED.
     * A person who signs in a new way with an email that already has an
     * account is asked before a second one is made: the call is refused with
     * FAILED_PRECONDITION carrying a google.rpc.ErrorInfo detail (domain
     * "stigmer.ai"), and nothing is written:
     *   - EMAIL_HAS_ACCOUNT — the identity provider confirmed the caller's
     *     email, and another account a person signs in to already has it.
     *     Sign in the way that account was made, or call
     *     provisionMySeparateAccount to start a separate one. Metadata
     *     created_at: when the oldest such account was made, in RFC 3339.
     * A caller whose email the provider does not confirm is never refused
     * this way, so nobody learns from it that an address has an account. Nor
     * is one who already holds a role on an organization, as someone who has
     * accepted an invitation does.
     * </pre>
     */
    public ai.stigmer.iam.identityaccount.v1.IdentityAccount provisionMyAccount(com.google.protobuf.Empty request) {
      return io.grpc.stub.ClientCalls.blockingUnaryCall(
          getChannel(), getProvisionMyAccountMethod(), getCallOptions(), request);
    }

    /**
     * <pre>
     * Provision the caller's own identity account, separate from any other
     * account that has their email.
     * What a client calls when provisionMyAccount was refused with
     * EMAIL_HAS_ACCOUNT and the person chose to start a new, empty account.
     * Everything else is provisionMyAccount's: the same callers are admitted,
     * the account is made from the same profile, and a retry returns the
     * existing account. The two accounts share an email and nothing else.
     * </pre>
     */
    public ai.stigmer.iam.identityaccount.v1.IdentityAccount provisionMySeparateAccount(com.google.protobuf.Empty request) {
      return io.grpc.stub.ClientCalls.blockingUnaryCall(
          getChannel(), getProvisionMySeparateAccountMethod(), getCallOptions(), request);
    }
  }

  /**
   * A stub to allow clients to do ListenableFuture-style rpc calls to service IdentityAccountCommandController.
   * <pre>
   * IdentityAccountCommandController handles write operations for identity accounts.
   * </pre>
   */
  public static final class IdentityAccountCommandControllerFutureStub
      extends io.grpc.stub.AbstractFutureStub<IdentityAccountCommandControllerFutureStub> {
    private IdentityAccountCommandControllerFutureStub(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      super(channel, callOptions);
    }

    @java.lang.Override
    protected IdentityAccountCommandControllerFutureStub build(
        io.grpc.Channel channel, io.grpc.CallOptions callOptions) {
      return new IdentityAccountCommandControllerFutureStub(channel, callOptions);
    }

    /**
     * <pre>
     * Create a new identity account.
     * </pre>
     */
    public com.google.common.util.concurrent.ListenableFuture<ai.stigmer.iam.identityaccount.v1.IdentityAccount> create(
        ai.stigmer.iam.identityaccount.v1.IdentityAccount request) {
      return io.grpc.stub.ClientCalls.futureUnaryCall(
          getChannel().newCall(getCreateMethod(), getCallOptions()), request);
    }

    /**
     * <pre>
     * Update an identity account: the fields update_mask names change, every other
     * field keeps its stored value.
     * resource.metadata.id names the identity account; apply finds one by slug. The slug
     * changes only through rename, and a mask naming a field another door
     * owns, or a path the identity account does not have, is refused with
     * INVALID_ARGUMENT naming the path.
     * An update is refused with ABORTED carrying a google.rpc.ErrorInfo detail
     * (domain "stigmer.ai"):
     *   - ETAG_MISMATCH — resource.metadata.etag is set and the identity account changed
     *     since that etag was read: read it again and make the change again.
     *     No metadata.
     *   - WRITE_CONFLICT — the identity account kept changing while the update was
     *     being saved: try again. No metadata.
     * </pre>
     */
    public com.google.common.util.concurrent.ListenableFuture<ai.stigmer.iam.identityaccount.v1.IdentityAccount> update(
        ai.stigmer.iam.identityaccount.v1.UpdateIdentityAccountInput request) {
      return io.grpc.stub.ClientCalls.futureUnaryCall(
          getChannel().newCall(getUpdateMethod(), getCallOptions()), request);
    }

    /**
     * <pre>
     * Delete an identity account.
     * </pre>
     */
    public com.google.common.util.concurrent.ListenableFuture<ai.stigmer.iam.identityaccount.v1.IdentityAccount> delete(
        ai.stigmer.iam.identityaccount.v1.IdentityAccountId request) {
      return io.grpc.stub.ClientCalls.futureUnaryCall(
          getChannel().newCall(getDeleteMethod(), getCallOptions()), request);
    }

    /**
     * <pre>
     * Create a federated identity account for an external platform user.
     * Called by platform backends (via API key) when a new user signs up on their
     * platform. The platform provides the user's OIDC subject identifier and profile
     * data. Under a provider in manual mode the account must exist before the user
     * can authenticate; a just-in-time provider creates it on first sign-in.
     * Returns the full identity account including its ID, which the platform uses
     * to grant roles through Grants.
     * Served by the Enterprise and Cloud editions; the open-source server
     * answers UNIMPLEMENTED.
     * Authorization: Requires can_create_identity_account on the organization
     * that owns the federation issuer.
     * </pre>
     */
    public com.google.common.util.concurrent.ListenableFuture<ai.stigmer.iam.identityaccount.v1.IdentityAccount> createFederatedAccount(
        ai.stigmer.iam.identityaccount.v1.CreateFederatedAccountInput request) {
      return io.grpc.stub.ClientCalls.futureUnaryCall(
          getChannel().newCall(getCreateFederatedAccountMethod(), getCallOptions()), request);
    }

    /**
     * <pre>
     * Update profile fields on a federated identity account.
     * Looks up the account by natural key (federation_issuer_ref + external_sub)
     * and updates email, name, and picture. Identity keys are immutable.
     * Called by platform backends when a user's profile changes on their platform.
     * Served by the Enterprise and Cloud editions; the open-source server
     * answers UNIMPLEMENTED.
     * Authorization: Requires can_create_identity_account on the organization
     * that owns the federation issuer.
     * </pre>
     */
    public com.google.common.util.concurrent.ListenableFuture<ai.stigmer.iam.identityaccount.v1.IdentityAccount> updateFederatedAccount(
        ai.stigmer.iam.identityaccount.v1.UpdateFederatedAccountInput request) {
      return io.grpc.stub.ClientCalls.futureUnaryCall(
          getChannel().newCall(getUpdateFederatedAccountMethod(), getCallOptions()), request);
    }

    /**
     * <pre>
     * Deprovision a federated identity account by revoking access or deleting it.
     * Looks up the account by natural key (federation_issuer_ref + external_sub).
     * When delete_account is false, revokes all its grants in the organization.
     * When delete_account is true, revokes policies and deletes the account.
     * Under a just-in-time provider, a deleted account is created again at
     * the user's next sign-in, with any role the provider grants automatically; a
     * revoked account that is kept is never granted a role at sign-in.
     * Called by platform backends during user offboarding.
     * Served by the Enterprise and Cloud editions; the open-source server
     * answers UNIMPLEMENTED.
     * Authorization: Requires can_create_identity_account on the organization
     * that owns the federation issuer.
     * </pre>
     */
    public com.google.common.util.concurrent.ListenableFuture<ai.stigmer.iam.identityaccount.v1.IdentityAccount> deprovisionFederatedAccount(
        ai.stigmer.iam.identityaccount.v1.DeprovisionFederatedAccountInput request) {
      return io.grpc.stub.ClientCalls.futureUnaryCall(
          getChannel().newCall(getDeprovisionFederatedAccountMethod(), getCallOptions()), request);
    }

    /**
     * <pre>
     * Create a service account: an organization's own non-person account for
     * automation, holding one organization role.
     * The account belongs to `org` for its whole life. It holds `role` on the
     * organization (admin, member or viewer; never owner) and acts only through
     * API keys created for it with ApiKeyCommandController.createForServiceAccount.
     * Its name is unique among the organization's service accounts; a name in
     * use answers ALREADY_EXISTS. A server running without sign-in answers
     * FAILED_PRECONDITION, since no key could authenticate there.
     * Rename it with update, change its role through Grants, and delete
     * it with delete, which ends every key it has.
     * Authorization: Requires can_create_identity_account on the organization.
     * A service account's own key is refused.
     * </pre>
     */
    public com.google.common.util.concurrent.ListenableFuture<ai.stigmer.iam.identityaccount.v1.IdentityAccount> createServiceAccount(
        ai.stigmer.iam.identityaccount.v1.CreateServiceAccountInput request) {
      return io.grpc.stub.ClientCalls.futureUnaryCall(
          getChannel().newCall(getCreateServiceAccountMethod(), getCallOptions()), request);
    }

    /**
     * <pre>
     * Provision the caller's own identity account.
     * The first-sign-in step every client runs when whoAmI() returns NOT_FOUND:
     * the console's identity gate, `stigmer auth login` and `stigmer auth whoami`,
     * and the SDK's ensureMyIdentityAccount. Derives the account from the
     * caller's token and the userinfo endpoint of the issuer that vouched for
     * it. Idempotent: returns the existing account on retry. A caller another
     * lane vouched for (an organization's federation issuer, a product
     * minting its users' tokens, a system lane) already has the account that
     * lane provisions, and is refused PERMISSION_DENIED.
     * A person who signs in a new way with an email that already has an
     * account is asked before a second one is made: the call is refused with
     * FAILED_PRECONDITION carrying a google.rpc.ErrorInfo detail (domain
     * "stigmer.ai"), and nothing is written:
     *   - EMAIL_HAS_ACCOUNT — the identity provider confirmed the caller's
     *     email, and another account a person signs in to already has it.
     *     Sign in the way that account was made, or call
     *     provisionMySeparateAccount to start a separate one. Metadata
     *     created_at: when the oldest such account was made, in RFC 3339.
     * A caller whose email the provider does not confirm is never refused
     * this way, so nobody learns from it that an address has an account. Nor
     * is one who already holds a role on an organization, as someone who has
     * accepted an invitation does.
     * </pre>
     */
    public com.google.common.util.concurrent.ListenableFuture<ai.stigmer.iam.identityaccount.v1.IdentityAccount> provisionMyAccount(
        com.google.protobuf.Empty request) {
      return io.grpc.stub.ClientCalls.futureUnaryCall(
          getChannel().newCall(getProvisionMyAccountMethod(), getCallOptions()), request);
    }

    /**
     * <pre>
     * Provision the caller's own identity account, separate from any other
     * account that has their email.
     * What a client calls when provisionMyAccount was refused with
     * EMAIL_HAS_ACCOUNT and the person chose to start a new, empty account.
     * Everything else is provisionMyAccount's: the same callers are admitted,
     * the account is made from the same profile, and a retry returns the
     * existing account. The two accounts share an email and nothing else.
     * </pre>
     */
    public com.google.common.util.concurrent.ListenableFuture<ai.stigmer.iam.identityaccount.v1.IdentityAccount> provisionMySeparateAccount(
        com.google.protobuf.Empty request) {
      return io.grpc.stub.ClientCalls.futureUnaryCall(
          getChannel().newCall(getProvisionMySeparateAccountMethod(), getCallOptions()), request);
    }
  }

  private static final int METHODID_CREATE = 0;
  private static final int METHODID_UPDATE = 1;
  private static final int METHODID_DELETE = 2;
  private static final int METHODID_CREATE_FEDERATED_ACCOUNT = 3;
  private static final int METHODID_UPDATE_FEDERATED_ACCOUNT = 4;
  private static final int METHODID_DEPROVISION_FEDERATED_ACCOUNT = 5;
  private static final int METHODID_CREATE_SERVICE_ACCOUNT = 6;
  private static final int METHODID_PROVISION_MY_ACCOUNT = 7;
  private static final int METHODID_PROVISION_MY_SEPARATE_ACCOUNT = 8;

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
        case METHODID_CREATE:
          serviceImpl.create((ai.stigmer.iam.identityaccount.v1.IdentityAccount) request,
              (io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount>) responseObserver);
          break;
        case METHODID_UPDATE:
          serviceImpl.update((ai.stigmer.iam.identityaccount.v1.UpdateIdentityAccountInput) request,
              (io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount>) responseObserver);
          break;
        case METHODID_DELETE:
          serviceImpl.delete((ai.stigmer.iam.identityaccount.v1.IdentityAccountId) request,
              (io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount>) responseObserver);
          break;
        case METHODID_CREATE_FEDERATED_ACCOUNT:
          serviceImpl.createFederatedAccount((ai.stigmer.iam.identityaccount.v1.CreateFederatedAccountInput) request,
              (io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount>) responseObserver);
          break;
        case METHODID_UPDATE_FEDERATED_ACCOUNT:
          serviceImpl.updateFederatedAccount((ai.stigmer.iam.identityaccount.v1.UpdateFederatedAccountInput) request,
              (io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount>) responseObserver);
          break;
        case METHODID_DEPROVISION_FEDERATED_ACCOUNT:
          serviceImpl.deprovisionFederatedAccount((ai.stigmer.iam.identityaccount.v1.DeprovisionFederatedAccountInput) request,
              (io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount>) responseObserver);
          break;
        case METHODID_CREATE_SERVICE_ACCOUNT:
          serviceImpl.createServiceAccount((ai.stigmer.iam.identityaccount.v1.CreateServiceAccountInput) request,
              (io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount>) responseObserver);
          break;
        case METHODID_PROVISION_MY_ACCOUNT:
          serviceImpl.provisionMyAccount((com.google.protobuf.Empty) request,
              (io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount>) responseObserver);
          break;
        case METHODID_PROVISION_MY_SEPARATE_ACCOUNT:
          serviceImpl.provisionMySeparateAccount((com.google.protobuf.Empty) request,
              (io.grpc.stub.StreamObserver<ai.stigmer.iam.identityaccount.v1.IdentityAccount>) responseObserver);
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
          getCreateMethod(),
          io.grpc.stub.ServerCalls.asyncUnaryCall(
            new MethodHandlers<
              ai.stigmer.iam.identityaccount.v1.IdentityAccount,
              ai.stigmer.iam.identityaccount.v1.IdentityAccount>(
                service, METHODID_CREATE)))
        .addMethod(
          getUpdateMethod(),
          io.grpc.stub.ServerCalls.asyncUnaryCall(
            new MethodHandlers<
              ai.stigmer.iam.identityaccount.v1.UpdateIdentityAccountInput,
              ai.stigmer.iam.identityaccount.v1.IdentityAccount>(
                service, METHODID_UPDATE)))
        .addMethod(
          getDeleteMethod(),
          io.grpc.stub.ServerCalls.asyncUnaryCall(
            new MethodHandlers<
              ai.stigmer.iam.identityaccount.v1.IdentityAccountId,
              ai.stigmer.iam.identityaccount.v1.IdentityAccount>(
                service, METHODID_DELETE)))
        .addMethod(
          getCreateFederatedAccountMethod(),
          io.grpc.stub.ServerCalls.asyncUnaryCall(
            new MethodHandlers<
              ai.stigmer.iam.identityaccount.v1.CreateFederatedAccountInput,
              ai.stigmer.iam.identityaccount.v1.IdentityAccount>(
                service, METHODID_CREATE_FEDERATED_ACCOUNT)))
        .addMethod(
          getUpdateFederatedAccountMethod(),
          io.grpc.stub.ServerCalls.asyncUnaryCall(
            new MethodHandlers<
              ai.stigmer.iam.identityaccount.v1.UpdateFederatedAccountInput,
              ai.stigmer.iam.identityaccount.v1.IdentityAccount>(
                service, METHODID_UPDATE_FEDERATED_ACCOUNT)))
        .addMethod(
          getDeprovisionFederatedAccountMethod(),
          io.grpc.stub.ServerCalls.asyncUnaryCall(
            new MethodHandlers<
              ai.stigmer.iam.identityaccount.v1.DeprovisionFederatedAccountInput,
              ai.stigmer.iam.identityaccount.v1.IdentityAccount>(
                service, METHODID_DEPROVISION_FEDERATED_ACCOUNT)))
        .addMethod(
          getCreateServiceAccountMethod(),
          io.grpc.stub.ServerCalls.asyncUnaryCall(
            new MethodHandlers<
              ai.stigmer.iam.identityaccount.v1.CreateServiceAccountInput,
              ai.stigmer.iam.identityaccount.v1.IdentityAccount>(
                service, METHODID_CREATE_SERVICE_ACCOUNT)))
        .addMethod(
          getProvisionMyAccountMethod(),
          io.grpc.stub.ServerCalls.asyncUnaryCall(
            new MethodHandlers<
              com.google.protobuf.Empty,
              ai.stigmer.iam.identityaccount.v1.IdentityAccount>(
                service, METHODID_PROVISION_MY_ACCOUNT)))
        .addMethod(
          getProvisionMySeparateAccountMethod(),
          io.grpc.stub.ServerCalls.asyncUnaryCall(
            new MethodHandlers<
              com.google.protobuf.Empty,
              ai.stigmer.iam.identityaccount.v1.IdentityAccount>(
                service, METHODID_PROVISION_MY_SEPARATE_ACCOUNT)))
        .build();
  }

  private static abstract class IdentityAccountCommandControllerBaseDescriptorSupplier
      implements io.grpc.protobuf.ProtoFileDescriptorSupplier, io.grpc.protobuf.ProtoServiceDescriptorSupplier {
    IdentityAccountCommandControllerBaseDescriptorSupplier() {}

    @java.lang.Override
    public com.google.protobuf.Descriptors.FileDescriptor getFileDescriptor() {
      return ai.stigmer.iam.identityaccount.v1.CommandProto.getDescriptor();
    }

    @java.lang.Override
    public com.google.protobuf.Descriptors.ServiceDescriptor getServiceDescriptor() {
      return getFileDescriptor().findServiceByName("IdentityAccountCommandController");
    }
  }

  private static final class IdentityAccountCommandControllerFileDescriptorSupplier
      extends IdentityAccountCommandControllerBaseDescriptorSupplier {
    IdentityAccountCommandControllerFileDescriptorSupplier() {}
  }

  private static final class IdentityAccountCommandControllerMethodDescriptorSupplier
      extends IdentityAccountCommandControllerBaseDescriptorSupplier
      implements io.grpc.protobuf.ProtoMethodDescriptorSupplier {
    private final java.lang.String methodName;

    IdentityAccountCommandControllerMethodDescriptorSupplier(java.lang.String methodName) {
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
      synchronized (IdentityAccountCommandControllerGrpc.class) {
        result = serviceDescriptor;
        if (result == null) {
          serviceDescriptor = result = io.grpc.ServiceDescriptor.newBuilder(SERVICE_NAME)
              .setSchemaDescriptor(new IdentityAccountCommandControllerFileDescriptorSupplier())
              .addMethod(getCreateMethod())
              .addMethod(getUpdateMethod())
              .addMethod(getDeleteMethod())
              .addMethod(getCreateFederatedAccountMethod())
              .addMethod(getUpdateFederatedAccountMethod())
              .addMethod(getDeprovisionFederatedAccountMethod())
              .addMethod(getCreateServiceAccountMethod())
              .addMethod(getProvisionMyAccountMethod())
              .addMethod(getProvisionMySeparateAccountMethod())
              .build();
        }
      }
    }
    return result;
  }
}
