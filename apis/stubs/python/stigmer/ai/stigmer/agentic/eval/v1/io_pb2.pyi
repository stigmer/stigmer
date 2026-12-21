import datetime

from ai.stigmer.commons.apiresource import field_options_pb2 as _field_options_pb2
from ai.stigmer.commons.apiresource import io_pb2 as _io_pb2
from ai.stigmer.commons.apiresource import status_pb2 as _status_pb2
from buf.validate import validate_pb2 as _validate_pb2
from google.protobuf import timestamp_pb2 as _timestamp_pb2
from google.protobuf.internal import containers as _containers
from google.protobuf import descriptor as _descriptor
from google.protobuf import message as _message
from collections.abc import Iterable as _Iterable, Mapping as _Mapping
from typing import ClassVar as _ClassVar, Optional as _Optional, Union as _Union

DESCRIPTOR: _descriptor.FileDescriptor

class EvalId(_message.Message):
    __slots__ = ("value",)
    VALUE_FIELD_NUMBER: _ClassVar[int]
    value: str
    def __init__(self, value: _Optional[str] = ...) -> None: ...

class PushEvalRequest(_message.Message):
    __slots__ = ("agent", "artifact", "artifact_upload_ref", "message", "tag", "replaces", "force")
    AGENT_FIELD_NUMBER: _ClassVar[int]
    ARTIFACT_FIELD_NUMBER: _ClassVar[int]
    ARTIFACT_UPLOAD_REF_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_FIELD_NUMBER: _ClassVar[int]
    TAG_FIELD_NUMBER: _ClassVar[int]
    REPLACES_FIELD_NUMBER: _ClassVar[int]
    FORCE_FIELD_NUMBER: _ClassVar[int]
    agent: _io_pb2.ApiResourceReference
    artifact: bytes
    artifact_upload_ref: str
    message: str
    tag: str
    replaces: str
    force: bool
    def __init__(self, agent: _Optional[_Union[_io_pb2.ApiResourceReference, _Mapping]] = ..., artifact: _Optional[bytes] = ..., artifact_upload_ref: _Optional[str] = ..., message: _Optional[str] = ..., tag: _Optional[str] = ..., replaces: _Optional[str] = ..., force: bool = ...) -> None: ...

class CreateEvalArtifactUploadUrlRequest(_message.Message):
    __slots__ = ("agent", "size_bytes")
    AGENT_FIELD_NUMBER: _ClassVar[int]
    SIZE_BYTES_FIELD_NUMBER: _ClassVar[int]
    agent: _io_pb2.ApiResourceReference
    size_bytes: int
    def __init__(self, agent: _Optional[_Union[_io_pb2.ApiResourceReference, _Mapping]] = ..., size_bytes: _Optional[int] = ...) -> None: ...

class EvalArtifactUploadUrl(_message.Message):
    __slots__ = ("url", "artifact_upload_ref", "ttl_seconds")
    URL_FIELD_NUMBER: _ClassVar[int]
    ARTIFACT_UPLOAD_REF_FIELD_NUMBER: _ClassVar[int]
    TTL_SECONDS_FIELD_NUMBER: _ClassVar[int]
    url: str
    artifact_upload_ref: str
    ttl_seconds: int
    def __init__(self, url: _Optional[str] = ..., artifact_upload_ref: _Optional[str] = ..., ttl_seconds: _Optional[int] = ...) -> None: ...

class AgentEvalsRef(_message.Message):
    __slots__ = ("agent", "version")
    AGENT_FIELD_NUMBER: _ClassVar[int]
    VERSION_FIELD_NUMBER: _ClassVar[int]
    agent: _io_pb2.ApiResourceReference
    version: str
    def __init__(self, agent: _Optional[_Union[_io_pb2.ApiResourceReference, _Mapping]] = ..., version: _Optional[str] = ...) -> None: ...

class EvalArchive(_message.Message):
    __slots__ = ("artifact", "digest")
    ARTIFACT_FIELD_NUMBER: _ClassVar[int]
    DIGEST_FIELD_NUMBER: _ClassVar[int]
    artifact: bytes
    digest: str
    def __init__(self, artifact: _Optional[bytes] = ..., digest: _Optional[str] = ...) -> None: ...

class BuildEvalCaseFromRunRequest(_message.Message):
    __slots__ = ("run_id", "case_name", "skill", "pass_when", "fail_when")
    RUN_ID_FIELD_NUMBER: _ClassVar[int]
    CASE_NAME_FIELD_NUMBER: _ClassVar[int]
    SKILL_FIELD_NUMBER: _ClassVar[int]
    PASS_WHEN_FIELD_NUMBER: _ClassVar[int]
    FAIL_WHEN_FIELD_NUMBER: _ClassVar[int]
    run_id: str
    case_name: str
    skill: str
    pass_when: str
    fail_when: str
    def __init__(self, run_id: _Optional[str] = ..., case_name: _Optional[str] = ..., skill: _Optional[str] = ..., pass_when: _Optional[str] = ..., fail_when: _Optional[str] = ...) -> None: ...

class EvalCaseArchive(_message.Message):
    __slots__ = ("case_name", "artifact", "digest", "notes")
    CASE_NAME_FIELD_NUMBER: _ClassVar[int]
    ARTIFACT_FIELD_NUMBER: _ClassVar[int]
    DIGEST_FIELD_NUMBER: _ClassVar[int]
    NOTES_FIELD_NUMBER: _ClassVar[int]
    case_name: str
    artifact: bytes
    digest: str
    notes: _containers.RepeatedScalarFieldContainer[str]
    def __init__(self, case_name: _Optional[str] = ..., artifact: _Optional[bytes] = ..., digest: _Optional[str] = ..., notes: _Optional[_Iterable[str]] = ...) -> None: ...

class AddEvalCaseFromRunRequest(_message.Message):
    __slots__ = ("run_id", "case_name", "skill", "message", "tag", "pass_when", "fail_when")
    RUN_ID_FIELD_NUMBER: _ClassVar[int]
    CASE_NAME_FIELD_NUMBER: _ClassVar[int]
    SKILL_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_FIELD_NUMBER: _ClassVar[int]
    TAG_FIELD_NUMBER: _ClassVar[int]
    PASS_WHEN_FIELD_NUMBER: _ClassVar[int]
    FAIL_WHEN_FIELD_NUMBER: _ClassVar[int]
    run_id: str
    case_name: str
    skill: str
    message: str
    tag: str
    pass_when: str
    fail_when: str
    def __init__(self, run_id: _Optional[str] = ..., case_name: _Optional[str] = ..., skill: _Optional[str] = ..., message: _Optional[str] = ..., tag: _Optional[str] = ..., pass_when: _Optional[str] = ..., fail_when: _Optional[str] = ...) -> None: ...

class AddEvalCaseRequest(_message.Message):
    __slots__ = ("agent", "case_name", "prompt", "pass_when", "fail_when", "message", "tag")
    AGENT_FIELD_NUMBER: _ClassVar[int]
    CASE_NAME_FIELD_NUMBER: _ClassVar[int]
    PROMPT_FIELD_NUMBER: _ClassVar[int]
    PASS_WHEN_FIELD_NUMBER: _ClassVar[int]
    FAIL_WHEN_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_FIELD_NUMBER: _ClassVar[int]
    TAG_FIELD_NUMBER: _ClassVar[int]
    agent: _io_pb2.ApiResourceReference
    case_name: str
    prompt: str
    pass_when: str
    fail_when: str
    message: str
    tag: str
    def __init__(self, agent: _Optional[_Union[_io_pb2.ApiResourceReference, _Mapping]] = ..., case_name: _Optional[str] = ..., prompt: _Optional[str] = ..., pass_when: _Optional[str] = ..., fail_when: _Optional[str] = ..., message: _Optional[str] = ..., tag: _Optional[str] = ...) -> None: ...

class RemoveEvalCaseRequest(_message.Message):
    __slots__ = ("agent", "case_name", "message")
    AGENT_FIELD_NUMBER: _ClassVar[int]
    CASE_NAME_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_FIELD_NUMBER: _ClassVar[int]
    agent: _io_pb2.ApiResourceReference
    case_name: str
    message: str
    def __init__(self, agent: _Optional[_Union[_io_pb2.ApiResourceReference, _Mapping]] = ..., case_name: _Optional[str] = ..., message: _Optional[str] = ...) -> None: ...

class EvalArchiveDownloadUrl(_message.Message):
    __slots__ = ("url", "ttl_seconds", "size_bytes", "digest")
    URL_FIELD_NUMBER: _ClassVar[int]
    TTL_SECONDS_FIELD_NUMBER: _ClassVar[int]
    SIZE_BYTES_FIELD_NUMBER: _ClassVar[int]
    DIGEST_FIELD_NUMBER: _ClassVar[int]
    url: str
    ttl_seconds: int
    size_bytes: int
    digest: str
    def __init__(self, url: _Optional[str] = ..., ttl_seconds: _Optional[int] = ..., size_bytes: _Optional[int] = ..., digest: _Optional[str] = ...) -> None: ...

class ListEvalVersionsInput(_message.Message):
    __slots__ = ("agent", "page_token", "page_size")
    AGENT_FIELD_NUMBER: _ClassVar[int]
    PAGE_TOKEN_FIELD_NUMBER: _ClassVar[int]
    PAGE_SIZE_FIELD_NUMBER: _ClassVar[int]
    agent: _io_pb2.ApiResourceReference
    page_token: str
    page_size: int
    def __init__(self, agent: _Optional[_Union[_io_pb2.ApiResourceReference, _Mapping]] = ..., page_token: _Optional[str] = ..., page_size: _Optional[int] = ...) -> None: ...

class EvalVersionEntry(_message.Message):
    __slots__ = ("digest", "pushed_at", "pushed_by", "tag", "is_current", "message")
    DIGEST_FIELD_NUMBER: _ClassVar[int]
    PUSHED_AT_FIELD_NUMBER: _ClassVar[int]
    PUSHED_BY_FIELD_NUMBER: _ClassVar[int]
    TAG_FIELD_NUMBER: _ClassVar[int]
    IS_CURRENT_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_FIELD_NUMBER: _ClassVar[int]
    digest: str
    pushed_at: _timestamp_pb2.Timestamp
    pushed_by: _status_pb2.ApiResourceAuditActor
    tag: str
    is_current: bool
    message: str
    def __init__(self, digest: _Optional[str] = ..., pushed_at: _Optional[_Union[datetime.datetime, _timestamp_pb2.Timestamp, _Mapping]] = ..., pushed_by: _Optional[_Union[_status_pb2.ApiResourceAuditActor, _Mapping]] = ..., tag: _Optional[str] = ..., is_current: bool = ..., message: _Optional[str] = ...) -> None: ...

class ListEvalVersionsResponse(_message.Message):
    __slots__ = ("entries", "next_page_token")
    ENTRIES_FIELD_NUMBER: _ClassVar[int]
    NEXT_PAGE_TOKEN_FIELD_NUMBER: _ClassVar[int]
    entries: _containers.RepeatedCompositeFieldContainer[EvalVersionEntry]
    next_page_token: str
    def __init__(self, entries: _Optional[_Iterable[_Union[EvalVersionEntry, _Mapping]]] = ..., next_page_token: _Optional[str] = ...) -> None: ...

class ListEvalCasesBySessionRequest(_message.Message):
    __slots__ = ("session_id",)
    SESSION_ID_FIELD_NUMBER: _ClassVar[int]
    session_id: str
    def __init__(self, session_id: _Optional[str] = ...) -> None: ...

class EvalCaseSourceList(_message.Message):
    __slots__ = ("entries",)
    ENTRIES_FIELD_NUMBER: _ClassVar[int]
    entries: _containers.RepeatedCompositeFieldContainer[SessionEvalCase]
    def __init__(self, entries: _Optional[_Iterable[_Union[SessionEvalCase, _Mapping]]] = ...) -> None: ...

class SessionEvalCase(_message.Message):
    __slots__ = ("eval_id", "case_name", "run_id", "added_at", "latest_eval_run_id")
    EVAL_ID_FIELD_NUMBER: _ClassVar[int]
    CASE_NAME_FIELD_NUMBER: _ClassVar[int]
    RUN_ID_FIELD_NUMBER: _ClassVar[int]
    ADDED_AT_FIELD_NUMBER: _ClassVar[int]
    LATEST_EVAL_RUN_ID_FIELD_NUMBER: _ClassVar[int]
    eval_id: str
    case_name: str
    run_id: str
    added_at: _timestamp_pb2.Timestamp
    latest_eval_run_id: str
    def __init__(self, eval_id: _Optional[str] = ..., case_name: _Optional[str] = ..., run_id: _Optional[str] = ..., added_at: _Optional[_Union[datetime.datetime, _timestamp_pb2.Timestamp, _Mapping]] = ..., latest_eval_run_id: _Optional[str] = ...) -> None: ...
