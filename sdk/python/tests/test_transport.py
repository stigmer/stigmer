"""Transport pins: the channel factory must receive responses above grpc's
4MB default (stigmer#702 — the server's limit is 10MB, and an invisible
client-side library default below it refused responses the server would
happily serve), and a client with no credential says how to pass one when the
server refuses it, on single calls and streams, without touching any other
error (stigmer#3965)."""

from __future__ import annotations

from concurrent import futures

import grpc
import pytest

from ai.stigmer.agentic.skill.v1 import io_pb2, query_pb2_grpc

from stigmer import StigmerClient, StigmerError, is_unauthenticated
from stigmer._transport import create_channel

_FIVE_MB = 5 * 1024 * 1024


class _OversizedArtifactServicer(query_pb2_grpc.SkillQueryControllerServicer):
    """Serves a getArtifact response above the 4MB grpc default."""

    def getArtifact(self, request, context):  # noqa: N802 - proto rpc name
        return io_pb2.GetArtifactResponse(artifact=b"\xab" * _FIVE_MB)


@pytest.fixture()
def oversized_artifact_server():
    server = grpc.server(
        futures.ThreadPoolExecutor(max_workers=1),
        # The server must be allowed to SEND the oversized response; the
        # subject under test is the client's receive cap.
        options=[("grpc.max_send_message_length", 10 * 1024 * 1024)],
    )
    query_pb2_grpc.add_SkillQueryControllerServicer_to_server(
        _OversizedArtifactServicer(), server
    )
    port = server.add_insecure_port("localhost:0")
    server.start()
    yield port
    server.stop(grace=None)


def test_receives_responses_above_grpc_default_cap(oversized_artifact_server):
    """A 5MB artifact response must arrive intact through create_channel
    (fails with RESOURCE_EXHAUSTED "received message larger than max"
    without the raised cap)."""
    channel = create_channel(
        f"localhost:{oversized_artifact_server}", "test-api-key", insecure=True
    )
    try:
        stub = query_pb2_grpc.SkillQueryControllerStub(channel)
        response = stub.getArtifact(
            io_pb2.GetArtifactRequest(
                artifact_storage_key="skills/org/skill/hash.zip"
            )
        )
        assert len(response.artifact) == _FIVE_MB
    finally:
        channel.close()


def test_a_key_and_a_provider_are_refused_together() -> None:
    with pytest.raises(ValueError, match="not both"):
        create_channel("localhost:1", "stk_key", insecure=True, get_access_token=lambda: "tok")


def test_a_server_streaming_call_carries_the_providers_token() -> None:
    """A session's event stream is server-streaming: it is authenticated the same way."""
    from stigmer._interceptors import AuthInterceptor

    sent: list[object] = []

    def continuation(details: grpc.ClientCallDetails, request: object) -> None:
        sent.extend(details.metadata or [])

    details = grpc.ClientCallDetails()
    details.method, details.timeout, details.metadata = "/x/y", None, None  # type: ignore[misc]
    details.credentials, details.wait_for_ready, details.compression = None, None, None  # type: ignore[misc]
    AuthInterceptor(lambda: "tok").intercept_unary_stream(continuation, details, object())
    assert sent == [("authorization", "Bearer tok")]


_REFUSAL = "stigmer: authentication token missing"
_HINT = (
    " This client has no credential: pass api_key= with an API key (keys start stk_,"
    ' for example os.environ["STIGMER_API_KEY"]), or get_access_token=.'
)


class _RefuseEverything(grpc.GenericRpcHandler):
    """Refuses every call, single or streaming, with one status."""

    def __init__(self, code: grpc.StatusCode) -> None:
        self._code = code

    def service(self, handler_call_details):
        def refuse(request, context):
            context.set_trailing_metadata((("reason", "from-server"),))
            context.abort(self._code, _REFUSAL)
            yield  # a generator, so the one handler answers both kinds of call

        return grpc.unary_stream_rpc_method_handler(refuse)


@pytest.fixture()
def refusing_target(request):
    server = grpc.server(futures.ThreadPoolExecutor(max_workers=1))
    server.add_generic_rpc_handlers((_RefuseEverything(request.param),))
    port = server.add_insecure_port("localhost:0")
    server.start()
    yield f"localhost:{port}"
    server.stop(grace=None)


def _single(channel, **kwargs):
    channel.unary_unary("/x/single")(b"", **kwargs)


def _single_future(channel, **kwargs):
    channel.unary_unary("/x/single").future(b"", **kwargs).result()


def _stream(channel, **kwargs):
    list(channel.unary_stream("/x/stream")(b"", **kwargs))


_UNAUTHENTICATED = grpc.StatusCode.UNAUTHENTICATED
_each_call = pytest.mark.parametrize("call", [_single, _single_future, _stream])


def _refusal(target, call, *, metadata=None, **credential) -> grpc.RpcError:
    with create_channel(target, credential.pop("api_key", None), insecure=True, **credential) as channel:
        with pytest.raises(grpc.RpcError) as caught:
            call(channel, metadata=metadata)
    return caught.value


@_each_call
@pytest.mark.parametrize("refusing_target", [_UNAUTHENTICATED], indirect=True)
def test_a_client_with_no_credential_is_told_how_to_pass_one(refusing_target, call) -> None:
    err = _refusal(refusing_target, call)
    assert err.details() == str(err) == f"{_REFUSAL}.{_HINT}"
    assert err.code() is _UNAUTHENTICATED
    assert ("reason", "from-server") in [tuple(item) for item in err.trailing_metadata()]


@_each_call
@pytest.mark.parametrize("refusing_target", [_UNAUTHENTICATED], indirect=True)
@pytest.mark.parametrize(
    "credential",
    [
        {"api_key": "stk_key"},
        {"get_access_token": lambda: "tok"},
        {"metadata": (("authorization", "Bearer expired"),)},
    ],
    ids=["api-key", "token-provider", "own-metadata"],
)
def test_a_refused_credential_keeps_the_servers_message(refusing_target, call, credential) -> None:
    assert _refusal(refusing_target, call, **credential).details() == _REFUSAL


@_each_call
@pytest.mark.parametrize("refusing_target", [grpc.StatusCode.PERMISSION_DENIED], indirect=True)
def test_another_refusal_keeps_the_servers_message(refusing_target, call) -> None:
    err = _refusal(refusing_target, call)
    assert err.details() == _REFUSAL
    assert err.code() is grpc.StatusCode.PERMISSION_DENIED


@pytest.mark.parametrize("refusing_target", [_UNAUTHENTICATED], indirect=True)
def test_the_clients_error_carries_the_hint(refusing_target) -> None:
    with StigmerClient(base_url=refusing_target, insecure=True) as client:
        with pytest.raises(StigmerError) as single:
            client.vaults.get("vlt_1")
        with pytest.raises(StigmerError) as stream:
            client.wait_for_turn("ses_1", "run_1", 0)
    for err in (single.value, stream.value):
        assert str(err) == f"{_REFUSAL}.{_HINT}"
        assert is_unauthenticated(err)
